/** Explicit opt-in. Never runs against production. Uses real DB/actions, mocked request identity only. */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { config } from "dotenv";
import { and, eq, inArray, sql } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { auditLog, matches, mlpTeams, mlpTies, players, rounds, sessions, signups } from "@/lib/db/schema";
import { makeT } from "@/lib/i18n/translate";
import type { Actor } from "@/lib/auth/policy";
import { createMlpScheduleAction, saveMlpTeamsAction } from "@/lib/mlp/actions";
import type { TeamInput } from "@/lib/mlp/rules";
import { createManualRoundAction, discardRoundAction, generateAllRoundsAction, generateRoundAction, rebuildMatchupsAction, reopenSessionAction, saveScoreAction, startSessionAction } from "./play-actions";
import { addPlayerAction, createSessionAction, setAttendanceAction, setPartnerAction, setSideAction } from "./actions";
import { updateSessionAction } from "./edit-actions";
import { loadCopySource } from "./copy-source";
import { closeStaleSessions } from "./auto-close";
import { getAllRounds } from "./queries";
import { planPerfectSchedule } from "@/lib/matchmaking/schedule";
import { planVersus } from "@/lib/matchmaking/versus";
import { createAllRounds } from "@/lib/matchmaking/service";

let actor: Actor;
class Redirected extends Error { constructor(public url: string) { super(url); } }
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => { throw new Redirected(url); },
  notFound: () => { throw new Error("notFound"); },
}));
vi.mock("@/lib/auth/permissions", () => ({ requireLogin: async () => actor, requireAdmin: async () => actor, requireSuperAdmin: async () => actor }));
vi.mock("@/lib/i18n/server", () => ({ getT: async () => makeT("en") }));
// The real planner, watched, so a test can see what the service told it.
vi.mock("@/lib/matchmaking/schedule", async (original) => {
  const real = await original<typeof import("@/lib/matchmaking/schedule")>();
  return { ...real, planPerfectSchedule: vi.fn(real.planPerfectSchedule) };
});
vi.mock("@/lib/matchmaking/versus", async (original) => {
  const real = await original<typeof import("@/lib/matchmaking/versus")>();
  return { ...real, planVersus: vi.fn(real.planVersus) };
});

describe.skipIf(process.env.RUN_DEV_INTEGRATION !== "1")("v1.7 back to setup, clearing scores and copying with players", () => {
  const ids: string[] = Array.from({ length: 18 }, () => randomUUID());
  const [organizer, otherAdmin] = ids;
  const made: string[] = [];
  let verified = false;
  const t = makeT("en");
  const db = () => getDb();

  const newSession = async (fields: Partial<typeof sessions.$inferInsert>, roster: string[]) => {
    const id = randomUUID();
    made.push(id);
    await db().insert(sessions).values({ id, title: "Setup integration", createdBy: organizer, courtCount: 2,
      courtNames: ["1", "2"], maxPlayers: roster.length, status: "live", rated: false, startsAt: new Date(), ...fields });
    await db().insert(signups).values(roster.map((playerId, i) => ({ sessionId: id, playerId, state: "in" as const,
      createdAt: new Date(Date.now() + i * 1000) })));
    return id;
  };
  const score = (matchId: string, a: number, b: number) => {
    const fd = new FormData(); fd.set("matchId", matchId); fd.set("scoreA", String(a)); fd.set("scoreB", String(b));
    return saveScoreAction({}, fd);
  };
  /** What the form sends: a list, such as the courts, is one field per item. */
  const formOf = (fields: Record<string, string | string[]>) => {
    const fd = new FormData();
    for (const [k, v] of Object.entries(fields)) for (const x of [v].flat()) fd.append(k, x);
    return fd;
  };
  const create = async (fields: Record<string, string | string[]>) => {
    try { await createSessionAction({}, formOf(fields)); } catch (e) {
      if (e instanceof Redirected) { const id = e.url.split("/").pop()!; made.push(id); return id; }
      throw e;
    }
    throw new Error("Create did not redirect");
  };

  beforeAll(async () => {
    config({ path: ".env.local", quiet: true });
    if (new URL(process.env.DATABASE_URL!).pathname !== "/pickleplay_dev") throw new Error("Development DB required");
    const probe = await getDb().execute<{ name: string }>(sql`select current_database() as name`);
    if (probe.rows[0]?.name !== "pickleplay_dev") throw new Error("Development DB required");
    verified = true;
    actor = { id: organizer, role: "admin" };
    await db().insert(players).values(ids.map((pid, i) => ({ id: pid, username: `v17setup_${pid}`, usernameLower: `v17setup_${pid}`,
      pinHash: "disabled-test-only", role: i < 2 ? "admin" as const : "player" as const })));
  }, 30000);
  afterAll(async () => {
    if (!verified) return;
    if (made.length) await db().delete(sessions).where(inArray(sessions.id, made));
    await db().delete(auditLog).where(inArray(auditLog.actorId, ids));
    await db().delete(players).where(inArray(players.id, ids));
  }, 30000);

  it("goes back to setup from a drawn regular session, only while nothing is scored, and only for its organizer", async () => {
    const id = await newSession({}, ids.slice(2, 10));
    await generateAllRoundsAction(id, 3);
    const games = await db().select().from(matches).where(eq(matches.sessionId, id));
    expect(games.length).toBeGreaterThan(0);

    // A scored game blocks it; the player who scored cannot clear it with 0–0.
    expect(await score(games[0].id, 11, 7)).toEqual({});
    await expect(reopenSessionAction(id)).rejects.toThrow(t("err.resultsExist"));
    actor = { id: games[0].a1, role: "player" };
    expect((await score(games[0].id, 0, 0)).error).toBe(t("schedule.error.tie"));
    // Another admin is not this session's organizer.
    actor = { id: otherAdmin, role: "admin" };
    expect((await score(games[0].id, 0, 0)).error).toBe(t("schedule.error.tie"));
    await expect(reopenSessionAction(id)).rejects.toThrow();

    // The organizer clears it; the row forgets the score and the log keeps it.
    actor = { id: organizer, role: "admin" };
    expect(await score(games[0].id, 0, 0)).toEqual({});
    const [cleared] = await db().select().from(matches).where(eq(matches.id, games[0].id));
    expect(cleared).toMatchObject({ status: "scheduled", scoreA: null, scoreB: null, enteredBy: null, editedAt: null });
    const [log] = await db().select().from(auditLog).where(and(eq(auditLog.targetId, games[0].id), eq(auditLog.action, "match.clear")));
    expect(JSON.parse(log.detail!)).toEqual({ scoreA: 11, scoreB: 7 });
    // 0–0 on an unscored match changes nothing.
    expect(await score(games[1].id, 0, 0)).toEqual({});

    await reopenSessionAction(id);
    expect(await db().select().from(matches).where(eq(matches.sessionId, id))).toHaveLength(0);
    expect(await db().select().from(rounds).where(eq(rounds.sessionId, id))).toHaveLength(0);
    expect((await db().select().from(sessions).where(eq(sessions.id, id)))[0].status).toBe("open");
    expect(await db().select().from(signups).where(eq(signups.sessionId, id))).toHaveLength(8);
    const [back] = await db().select().from(auditLog).where(and(eq(auditLog.targetId, id), eq(auditLog.action, "session.back_to_setup")));
    expect(JSON.parse(back.detail!)).toEqual({ discardedMatches: games.length });
  }, 120000);

  const teamsOf = (roster: string[]): TeamInput[] => Array.from({ length: 4 }, (_, i) => ({
    name: `Setup team ${i + 1}`, m1: roster[i * 4], w1: roster[i * 4 + 1], m2: roster[i * 4 + 2], w2: roster[i * 4 + 3],
    women1: roster[i * 4 + 1], women2: roster[i * 4 + 3], men1: roster[i * 4], men2: roster[i * 4 + 2],
  }));

  it.each([5,6])("creates, edits, copies and redraws Mini MLP with %i courts",async courts=>{
    const roster=ids.slice(2,18),courtNames=Array.from({length:courts},(_,i)=>String(i+1));
    const fields={title:"Extra courts",startsAt:new Date().toISOString(),courtNames,format:"mlp",maxPlayers:"16"};
    const id=await create({...fields,invite:roster});
    await saveMlpTeamsAction(id,teamsOf(roster));
    const fd=formOf({...fields,sessionId:id});
    await expect(updateSessionAction({},fd)).rejects.toBeInstanceOf(Redirected);
    const copy=await loadCopySource(actor,id,true);
    expect(copy!.courts).toEqual(courtNames);expect(copy!.teams).toHaveLength(4);
    const copied=await create({...fields,courtNames:copy!.courts,copyFrom:id,invite:copy!.players!});
    expect(await db().select().from(mlpTeams).where(eq(mlpTeams.sessionId,copied))).toHaveLength(4);
    await startSessionAction(id);await createMlpScheduleAction(id);
    expect((await updateSessionAction({},fd)).error).toBe(t("err.sessionStarted"));
    await reopenSessionAction(id);await startSessionAction(id);await createMlpScheduleAction(id);
    expect((await db().select().from(sessions).where(eq(sessions.id,id)))[0].courtCount).toBe(courts);
    expect(await db().select().from(matches).where(eq(matches.sessionId,id))).toHaveLength(24);
    await reopenSessionAction(id);
    for(const action of [createSessionAction,updateSessionAction]) {
      for(const invalid of [{format:"mlp",courtNames:["1","2","3"]},{format:"mlp",courtNames:["1","2","3","4","5","6","7"]},
        {format:"regular",courtNames},{format:"mlp",courtNames:["1","2","3","4","4"]},{format:"mlp",courtNames:["1","2","3","4",""]},
        {format:"mlp",courtNames:"1, 2, 3, 4"},{format:"mlp",maxPlayers:"28"}]) {
        expect((await action({},formOf({...fields,sessionId:id,...invalid}))).error).toBeTruthy();
      }
    }
  },120000);

  it("undoes a Mini MLP draw once its score is cleared, keeping teams so they can be fixed and redrawn", async () => {
    const roster = ids.slice(2, 18);
    const id = await newSession({ format: "mlp", courtCount: 4, courtNames: ["1", "2", "3", "4"], maxPlayers: 16 }, roster);
    await saveMlpTeamsAction(id, teamsOf(roster), true);
    await createMlpScheduleAction(id);
    const [first] = await db().select().from(matches).where(eq(matches.sessionId, id)).limit(1);
    expect(await score(first.id, 11, 4)).toEqual({});
    await expect(reopenSessionAction(id)).rejects.toThrow(t("err.resultsExist"));
    expect(await score(first.id, 0, 0)).toEqual({});
    await reopenSessionAction(id);

    expect(await db().select().from(mlpTies).where(eq(mlpTies.sessionId, id))).toHaveLength(0);
    expect(await db().select().from(matches).where(eq(matches.sessionId, id))).toHaveLength(0);
    expect(await db().select().from(mlpTeams).where(eq(mlpTeams.sessionId, id))).toHaveLength(4);
    expect((await db().select().from(sessions).where(eq(sessions.id, id)))[0].mlpRandomMixed).toBe(true);
    // Teams are editable again: swap two players between teams, then start and redraw.
    const fixed = teamsOf(roster);
    [fixed[0].w2, fixed[1].w2] = [fixed[1].w2, fixed[0].w2];
    [fixed[0].women2, fixed[1].women2] = [fixed[0].w2, fixed[1].w2];
    await saveMlpTeamsAction(id, fixed);
    expect((await db().select().from(sessions).where(eq(sessions.id, id)))[0].mlpRandomMixed).toBe(false);
    await startSessionAction(id);
    await createMlpScheduleAction(id);
    expect(await db().select().from(matches).where(eq(matches.sessionId, id))).toHaveLength(24);
  }, 120000);

  it("copies with players: everyone in order, plus Mini MLP teams or fixed pairs when they still fit", async () => {
    const roster = ids.slice(2, 18);
    const mlpSource = await newSession({ format: "mlp", courtCount: 4, courtNames: ["1", "2", "3", "4"], maxPlayers: 16 }, roster);
    await saveMlpTeamsAction(mlpSource, teamsOf(roster), true);
    await db().update(sessions).set({ status: "closed" }).where(eq(sessions.id, mlpSource));

    const copy = await loadCopySource(actor, mlpSource, true);
    expect(copy?.mlpRandomMixed).toBe(true);
    expect((await loadCopySource(actor,mlpSource,false))?.mlpRandomMixed).toBe(true);
    expect(copy?.players).toEqual(roster);
    expect(copy?.teams).toHaveLength(4);
    const base = { title: "Copied", startsAt: new Date().toISOString(), courtNames: ["1", "2", "3", "4"], format: "mlp", maxPlayers: "16" };

    const whole = await create({ ...base, invite: copy!.players!, copyFrom: mlpSource,mlpRandomMixed:String(copy!.mlpRandomMixed) });
    expect((await db().select().from(sessions).where(eq(sessions.id,whole)))[0].mlpRandomMixed).toBe(true);
    const copiedTeams = await db().select().from(mlpTeams).where(eq(mlpTeams.sessionId, whole));
    const lineup = ({ name, m1, m2, w1, w2, women1, women2, men1, men2 }: TeamInput) =>
      ({ name, m1, m2, w1, w2, women1, women2, men1, men2 });
    expect(copiedTeams.sort((a, b) => a.slot - b.slot).map(lineup)).toEqual(teamsOf(roster).map(lineup));
    expect((await db().select().from(signups).where(eq(signups.sessionId, whole))).every((s) => s.state === "in")).toBe(true);

    // One player unticked: the players still copy, the teams don't.
    const partial = await create({ ...base, invite: copy!.players!.slice(1), copyFrom: mlpSource });
    expect(await db().select().from(mlpTeams).where(eq(mlpTeams.sessionId, partial))).toHaveLength(0);
    expect(await db().select().from(signups).where(eq(signups.sessionId, partial))).toHaveLength(15);

    // Fixed pairs; the eleventh player is past capacity and queues.
    const fixedSource = await newSession({ format: "fixed", maxPlayers: 10, status: "closed" }, roster.slice(0, 10));
    for (let i = 0; i < 10; i += 2) {
      await db().update(signups).set({ partnerId: roster[i + 1] }).where(and(eq(signups.sessionId, fixedSource), eq(signups.playerId, roster[i])));
      await db().update(signups).set({ partnerId: roster[i] }).where(and(eq(signups.sessionId, fixedSource), eq(signups.playerId, roster[i + 1])));
    }
    const fixedCopy = await loadCopySource(actor, fixedSource, true);
    expect(fixedCopy?.pairs).toHaveLength(5);
    const paired = await create({ title: "Copied pairs", startsAt: new Date().toISOString(), courtNames: ["1", "2"], format: "fixed",
      maxPlayers: "9", invite: [...fixedCopy!.players!, roster[10]], copyFrom: fixedSource });
    const rows = await db().select().from(signups).where(eq(signups.sessionId, paired));
    const partnerOf = new Map(rows.map((r) => [r.playerId, r.partnerId]));
    for (let i = 0; i < 8; i += 2) expect(partnerOf.get(roster[i])).toBe(roster[i + 1]);
    // The fifth pair's second player is tenth, past a capacity of nine: unpaired, waitlisted.
    expect(partnerOf.get(roster[8])).toBeNull();
    expect(rows.filter((r) => r.state === "waitlist").map((r) => r.playerId).sort()).toEqual([roster[9], roster[10]].sort());

    // A private source is invisible to an admin who wasn't in it: nothing copies.
    await db().update(sessions).set({ isPrivate: true }).where(eq(sessions.id, mlpSource));
    actor = { id: otherAdmin, role: "admin" };
    expect(await loadCopySource(actor, mlpSource, true)).toBeNull();
    const blind = await create({ ...base, invite: copy!.players!, copyFrom: mlpSource });
    expect(await db().select().from(mlpTeams).where(eq(mlpTeams.sessionId, blind))).toHaveLength(0);
    actor = { id: organizer, role: "admin" };
  }, 180000);

  it("v2.0: raising the player limit on Edit promotes the waitlist in join order", async () => {
    actor = { id: organizer, role: "admin" };
    const roster = ids.slice(2, 6);
    const id = await newSession({ status: "open", maxPlayers: 4 }, roster);
    await db().insert(signups).values([
      { sessionId: id, playerId: ids[6], state: "waitlist", waitlistPos: 1, createdAt: new Date(Date.now() + 10_000) },
      { sessionId: id, playerId: ids[7], state: "waitlist", waitlistPos: 2, createdAt: new Date(Date.now() + 11_000) },
      { sessionId: id, playerId: ids[8], state: "waitlist", waitlistPos: 3, createdAt: new Date(Date.now() + 12_000) },
    ]);
    const fd = formOf({ sessionId: id, title: "Raised", startsAt: new Date().toISOString(), courtNames: ["1", "2"], format: "regular", maxPlayers: "6" });
    await expect(updateSessionAction({}, fd)).rejects.toBeInstanceOf(Redirected);
    const rows = await db().select().from(signups).where(eq(signups.sessionId, id));
    const state = new Map(rows.map((r) => [r.playerId, [r.state, r.waitlistPos] as const]));
    expect(state.get(ids[6])).toEqual(["in", null]);
    expect(state.get(ids[7])).toEqual(["in", null]);
    expect(state.get(ids[8])).toEqual(["waitlist", 1]);
  }, 60000);

  it("v2.0: fixed partners refuses to build rounds until two pairs exist, and never stores an empty round", async () => {
    actor = { id: organizer, role: "admin" };
    const roster = ids.slice(2, 10);
    const id = await newSession({ format: "fixed" }, roster);
    await expect(generateAllRoundsAction(id, 3)).rejects.toThrow(t("err.needTwoPairs"));
    await setPartnerAction(id, roster[0], roster[1]);
    await expect(generateAllRoundsAction(id, 3)).rejects.toThrow(t("err.needTwoPairs"));
    expect(await db().select().from(rounds).where(eq(rounds.sessionId, id))).toHaveLength(0);
    await setPartnerAction(id, roster[2], roster[3]);
    await generateAllRoundsAction(id, 3);
    const rs = await db().select().from(rounds).where(eq(rounds.sessionId, id));
    expect(rs).toHaveLength(3);
    for (const r of rs) expect(await db().select().from(matches).where(eq(matches.roundId, r.id))).toHaveLength(1);
  }, 60000);

  it("v2.0: a closed session's last round cannot be discarded; an unknown invite is a form error", async () => {
    actor = { id: organizer, role: "admin" };
    const id = await newSession({}, ids.slice(2, 10));
    await generateAllRoundsAction(id, 1);
    const [round] = await db().select().from(rounds).where(eq(rounds.sessionId, id));
    await db().update(sessions).set({ status: "closed" }).where(eq(sessions.id, id));
    await expect(discardRoundAction(id, round.id)).rejects.toThrow(t("err.sessionClosed"));
    expect(await db().select().from(rounds).where(eq(rounds.sessionId, id))).toHaveLength(1);

    const fd = formOf({ title: "Bad invite", startsAt: new Date().toISOString(), courtNames: ["1", "2"], format: "regular", maxPlayers: "8",
      invite: [ids[2], randomUUID()] });
    expect(await createSessionAction({}, fd)).toEqual({ error: t("err.inviteUnknown") });
  }, 60000);

  /** Every game of a session, with its round's number, and how often each pair partnered and met. */
  const drawnIn = async (id: string) => {
    const robin = await db().select().from(rounds).where(eq(rounds.sessionId, id));
    const indexOf = new Map(robin.map((r) => [r.id, r.index]));
    const games = (await db().select().from(matches).where(eq(matches.sessionId, id)))
      .map((g) => ({ ...g, round: indexOf.get(g.roundId!)! }))
      .sort((a, b) => a.round - b.round);
    const partnered = new Map<string, number>();
    const met = new Map<string, number>();
    const count = (counts: Map<string, number>, a: string, b: string) => {
      const pair = [a, b].sort().join("|");
      counts.set(pair, (counts.get(pair) ?? 0) + 1);
    };
    for (const g of games) {
      count(partnered, g.a1, g.a2);
      count(partnered, g.b1, g.b2);
      for (const a of [g.a1, g.a2]) for (const b of [g.b1, g.b2]) count(met, a, b);
    }
    return { games, indexes: robin.map((r) => r.index).sort((a, b) => a - b), partnered, met };
  };

  it("regular round robin: partner everyone once, and a late arrival is drawn in without a repeat", async () => {
    actor = { id: organizer, role: "admin" };
    const late = ids[10];
    const id = await newSession({ format: "regular", maxPlayers: 9 }, ids.slice(2, 10));
    await generateAllRoundsAction(id, 7);
    const whole = await drawnIn(id);
    expect(whole.indexes).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(whole.partnered.size).toBe(28);
    expect([...whole.partnered.values()].every((n) => n === 1)).toBe(true);

    // Two rounds in, a ninth player turns up and the organizer rebuilds the rest.
    const played = whole.games.filter((g) => g.round <= 2);
    for (const g of played) expect(await score(g.id, 11, 7)).toEqual({});
    await db().insert(signups).values({ sessionId: id, playerId: late, state: "in", createdAt: new Date() });
    await rebuildMatchupsAction(id, 6);

    const rebuilt = await drawnIn(id);
    expect(rebuilt.indexes).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(rebuilt.games.filter((g) => g.round <= 2).map((g) => g.id).sort()).toEqual(played.map((g) => g.id).sort());
    expect(rebuilt.games).toHaveLength(16);
    expect([...rebuilt.partnered.values()].every((n) => n === 1)).toBe(true);
    expect(rebuilt.games.filter((g) => [g.a1, g.a2, g.b1, g.b2].includes(late))).toHaveLength(6);

    await generateRoundAction(id);
    expect((await drawnIn(id)).indexes).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
  }, 60000);

  it("partner once, face twice: the same exact draw whoever is playing, and a rebuild keeps to it", async () => {
    actor = { id: organizer, role: "admin" };
    const roster = ids.slice(2, 10);
    const expectExact = async (id: string) => {
      const { games, partnered, met } = await drawnIn(id);
      expect(games).toHaveLength(14);
      expect(partnered.size).toBe(28);
      expect([...partnered.values()].every((n) => n === 1)).toBe(true);
      expect(met.size).toBe(28);
      expect([...met.values()].every((n) => n === 2)).toBe(true);
    };
    try {
      for (const men of [8, 4]) {
        for (const [i, id] of roster.entries()) {
          await db().update(players).set({ gender: i < men ? "male" : "female" }).where(eq(players.id, id));
        }
        const id = await newSession({ format: "opponent" }, roster);
        await generateAllRoundsAction(id, 7);
        await expectExact(id);

        if (men === 4) {
          for (const g of (await drawnIn(id)).games.filter((x) => x.round <= 5)) await score(g.id, 11, 7);
          await rebuildMatchupsAction(id, 2);
          await expectExact(id);
          expect((await drawnIn(id)).indexes).toEqual([1, 2, 3, 4, 5, 6, 7]);
        }
      }
    } finally {
      await db().update(players).set({ gender: "unspecified" }).where(inArray(players.id, roster));
    }
  }, 90000);

  it("partner once, face twice: one leaves, one arrives, and still nobody meets a third time", async () => {
    actor = { id: organizer, role: "admin" };
    const roster = ids.slice(2, 10);
    const [leaver, arrival] = [roster[0], ids[10]];
    const id = await newSession({ format: "opponent", maxPlayers: 9 }, roster);
    await generateAllRoundsAction(id, 7);
    for (const g of (await drawnIn(id)).games.filter((x) => x.round <= 2)) expect(await score(g.id, 11, 7)).toEqual({});
    await db().update(signups).set({ attended: false }).where(and(eq(signups.sessionId, id), eq(signups.playerId, leaver)));
    await db().insert(signups).values({ sessionId: id, playerId: arrival, state: "in", createdAt: new Date() });
    await rebuildMatchupsAction(id, 5);

    const { games, indexes, partnered, met } = await drawnIn(id);
    expect(indexes).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(Math.max(...partnered.values())).toBe(1);
    expect(Math.max(...met.values())).toBe(2);
    const roundsOf = (p: string) =>
      games.filter((g) => [g.a1, g.a2, g.b1, g.b2].includes(p)).map((g) => g.round).sort((a, b) => a - b);
    expect(roundsOf(leaver)).toEqual([1, 2]);
    expect(roundsOf(arrival)).toEqual([3, 4, 5, 6, 7]);
  }, 60000);

  it.each(["regular", "balanced"] as const)("a refused rebuild leaves a %s night as it was", async (format) => {
    actor = { id: organizer, role: "admin" };
    const roster = ids.slice(2, 10);
    const id = await newSession({ format }, roster);
    await generateAllRoundsAction(id, 3);
    const drawn = (await drawnIn(id)).games;
    const unchanged = async () =>
      expect((await drawnIn(id)).games.map((g) => g.id).sort()).toEqual(drawn.map((g) => g.id).sort());
    expect(await score(drawn.find((g) => g.round === 2)!.id, 11, 7)).toEqual({});

    // That score came in after the rebuild had counted its round as unplayed.
    const every = await db().select({ id: rounds.id }).from(rounds).where(eq(rounds.sessionId, id));
    await expect(createAllRounds(id, 3, every.map((r) => r.id))).rejects.toThrow(t("err.rebuildScored"));
    await unchanged();

    // Too few people left to draw for.
    await db().update(signups).set({ attended: false })
      .where(and(eq(signups.sessionId, id), inArray(signups.playerId, roster.slice(3))));
    await expect(rebuildMatchupsAction(id, 3)).rejects.toThrow(t("err.needFourPresent"));
    await unchanged();
  }, 60000);

  /** Team 1's two are always stored first, so this is every game as [team 1's pair, team 2's pair]. */
  const pairsIn = async (id: string) =>
    (await db().select().from(matches).where(eq(matches.sessionId, id))).map((m) => [[m.a1, m.a2], [m.b1, m.b2]]);
  const sidesIn = async (id: string) =>
    new Map((await db().select().from(signups).where(eq(signups.sessionId, id))).map((s) => [s.playerId, s.side]));

  it("team vs team: from the create form to the last round, always one team against the other", async () => {
    actor = { id: organizer, role: "superadmin" };
    const [red, blue, sub] = [ids.slice(0, 8), ids.slice(8, 16), ids[16]];
    const fields = { title: "Red vs Blue", startsAt: new Date().toISOString(), courtNames: ["1", "2", "3", "4"], maxPlayers: "16" };
    const teams = { format: "versus", teamNames: ["Red", " Blue "], invite: [...red, ...blue], side1: red, side2: blue };
    expect((await createSessionAction({}, formOf({ ...fields, ...teams, teamNames: ["Red", "red"] }))).error).toBe(t("err.teamNamesSame"));
    const id = await create({ ...fields, ...teams });
    expect((await db().select().from(sessions).where(eq(sessions.id, id)))[0].teamNames).toEqual(["Red", "Blue"]);
    const chosen = await sidesIn(id);
    expect(red.every((p) => chosen.get(p) === 1) && blue.every((p) => chosen.get(p) === 2)).toBe(true);

    // Seven rounds: 28 games, and everyone partners each teammate once.
    await startSessionAction(id);
    await generateAllRoundsAction(id, 7);
    const drawn = await pairsIn(id);
    expect(drawn).toHaveLength(28);
    expect(drawn.every(([one, two]) => one.every((p) => red.includes(p)) && two.every((p) => blue.includes(p)))).toBe(true);
    expect(new Set(drawn.flat().map((pair) => [...pair].sort().join())).size).toBe(56);

    // The first round is played, and then one of Red has to leave.
    const [first] = await db().select().from(rounds).where(and(eq(rounds.sessionId, id), eq(rounds.index, 1)));
    const played = await db().select().from(matches).where(eq(matches.roundId, first.id));
    for (const m of played) expect(await score(m.id, 11, 6)).toEqual({});
    await expect(setSideAction(id, red[0], 2)).rejects.toThrow(t("err.teamHasGames"));
    await setAttendanceAction(id, red[0], false);
    await addPlayerAction(id, sub);
    await expect(generateRoundAction(id)).rejects.toThrow(t("versus.needTeam"));
    await expect(rebuildMatchupsAction(id, 6)).rejects.toThrow(t("versus.needTeam"));
    expect(await pairsIn(id)).toHaveLength(28); // a refused rebuild takes nothing away
    await setSideAction(id, sub, 1);
    await rebuildMatchupsAction(id, 6);

    const after = await pairsIn(id);
    expect(after).toHaveLength(28);
    expect(after.every(([one, two]) => one.every((p) => p === sub || red.includes(p)) && two.every((p) => blue.includes(p)))).toBe(true);
    expect(after.filter(([one]) => one.includes(sub))).toHaveLength(6);
    expect(after.filter(([one]) => one.includes(red[0]))).toHaveLength(1);
    expect(new Set(after.flat().map((pair) => [...pair].sort().join())).size).toBe(56);

    // By hand: a court entered the wrong way round is stored team 1 first, and a mixed pair is refused.
    await expect(createManualRoundAction(id, [[red[1], blue[1], red[2], blue[2]]])).rejects.toThrow(t("err.manualSides"));
    await createManualRoundAction(id, [[blue[1], blue[2], red[1], red[2]]]);
    expect((await pairsIn(id)).filter(([one, two]) => one.join() === [red[1], red[2]].join() && two.join() === [blue[1], blue[2]].join()).length)
      .toBeGreaterThan(0);
  }, 120000);

  it("team vs team: rounds worked out for teams that have changed since are not saved", async () => {
    const [red, blue] = [ids.slice(2, 6), ids.slice(6, 10)];
    const id = await newSession({ format: "versus", teamNames: ["Red", "Blue"] }, [...red, ...blue]);
    for (const p of [...red, ...blue]) await setSideAction(id, p, red.includes(p) ? 1 : 2);
    await generateAllRoundsAction(id, 3);
    const drawn = await pairsIn(id);
    expect(drawn).toHaveLength(6);

    // While the next ones are being worked out, somebody is moved on another phone.
    const { planVersus: real } = await vi.importActual<typeof import("@/lib/matchmaking/versus")>("@/lib/matchmaking/versus");
    vi.mocked(planVersus).mockImplementationOnce((here, ...rest) => {
      here.find((p) => p.id === red[0])!.side = 2;
      return real(here, ...rest);
    });
    await expect(rebuildMatchupsAction(id, 3)).rejects.toThrow(t("err.actionFailed"));
    expect(await pairsIn(id)).toEqual(drawn);
    await rebuildMatchupsAction(id, 3);
    expect(await pairsIn(id)).toHaveLength(6);
  }, 60000);

  it("team vs team: a copy with players keeps the teams, and another format drops their names", async () => {
    actor = { id: organizer, role: "superadmin" };
    const [red, blue] = [ids.slice(2, 6), ids.slice(6, 10)];
    const source = await newSession({ format: "versus", teamNames: ["Red", "Blue"], status: "closed" }, [...red, ...blue]);
    for (const p of [...red, ...blue]) {
      await db().update(signups).set({ side: red.includes(p) ? 1 : 2 }).where(and(eq(signups.sessionId, source), eq(signups.playerId, p)));
    }
    const copy = await loadCopySource(actor, source, true);
    expect(copy?.teamNames).toEqual(["Red", "Blue"]);
    expect(copy?.sides).toEqual(Object.fromEntries([...red.map((p) => [p, 1]), ...blue.map((p) => [p, 2])]));
    expect((await loadCopySource(actor, source, false))?.sides).toBeUndefined();

    const open = await newSession({ format: "versus", teamNames: ["Red", "Blue"], status: "open" }, [...red, ...blue]);
    const edit = { sessionId: open, title: "Edited", startsAt: new Date().toISOString(), courtNames: ["1", "2"], maxPlayers: "8" };
    const nameIs = async () => (await db().select().from(sessions).where(eq(sessions.id, open)))[0].teamNames;
    await expect(updateSessionAction({}, formOf({ ...edit, format: "versus", teamNames: ["Green", ""] }))).rejects.toBeInstanceOf(Redirected);
    expect(await nameIs()).toEqual(["Green", ""]);
    await expect(updateSessionAction({}, formOf({ ...edit, format: "regular" }))).rejects.toBeInstanceOf(Redirected);
    expect(await nameIs()).toBeNull();
    await expect(setSideAction(open, red[0], 2)).rejects.toThrow(t("err.actionFailed"));
  }, 120000);

  it("tells the planner genders and ratings on a gender-balanced night, and never asks it about a regular one", async () => {
    actor = { id: organizer, role: "admin" };
    const told = vi.mocked(planPerfectSchedule);
    told.mockClear();
    await generateAllRoundsAction(await newSession({ format: "regular" }, ids.slice(2, 10)), 7);
    expect(told).not.toHaveBeenCalled();
    await generateAllRoundsAction(await newSession({ format: "gender" }, ids.slice(2, 10)), 7);
    expect(told).toHaveBeenCalledTimes(1);
    expect(told.mock.calls[0][3]!.genders).toHaveLength(8);
    expect(told.mock.calls[0][3]!.ratings).toHaveLength(8);
  }, 30000);

  it("numbers the rounds there are, and discards the last one, after one in the middle is removed", async () => {
    actor = { id: organizer, role: "admin" };
    const id = await newSession({}, ids.slice(2, 10));
    await generateAllRoundsAction(id, 4);
    const [first] = await db().select().from(rounds).where(and(eq(rounds.sessionId, id), eq(rounds.index, 1)));
    await db().delete(matches).where(eq(matches.roundId, first.id));
    await db().delete(rounds).where(eq(rounds.id, first.id));

    const shown = await getAllRounds(id, ["1", "2"], "en");
    expect(shown.map((r) => r.index)).toEqual([1, 2, 3]);
    await discardRoundAction(id, shown[2].id);
    expect((await getAllRounds(id, ["1", "2"], "en")).map((r) => r.id)).toEqual(shown.slice(0, 2).map((r) => r.id));
  }, 30000);

  it("closes a night 48 hours after it started or was created, whichever is later", async () => {
    const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000);
    const roster = ids.slice(2, 6);
    const [loggedLate, forgotten, upcoming] = [
      await newSession({ startsAt: daysAgo(5) }, roster),
      await newSession({ startsAt: daysAgo(3), createdAt: daysAgo(6) }, roster),
      await newSession({ startsAt: daysAgo(-1), createdAt: daysAgo(6) }, roster),
    ];
    await closeStaleSessions();
    const status = async (id: string) => (await db().select({ s: sessions.status }).from(sessions).where(eq(sessions.id, id)))[0].s;
    expect([await status(loggedLate), await status(forgotten), await status(upcoming)]).toEqual(["live", "closed", "live"]);
  }, 30000);
});
