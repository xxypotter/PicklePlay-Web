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
import { discardRoundAction, generateAllRoundsAction, generateRoundAction, rebuildMatchupsAction, reopenSessionAction, saveScoreAction, startSessionAction } from "./play-actions";
import { createSessionAction, setPartnerAction } from "./actions";
import { updateSessionAction } from "./edit-actions";
import { loadCopySource } from "./copy-source";
import { closeStaleSessions } from "./auto-close";
import { getAllRounds } from "./queries";
import { planPerfectSchedule } from "@/lib/matchmaking/schedule";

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
  const create = async (fields: Record<string, string | string[]>) => {
    const fd = new FormData();
    for (const [k, v] of Object.entries(fields)) for (const x of [v].flat()) fd.append(k, x);
    try { await createSessionAction({}, fd); } catch (e) {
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
    const roster=ids.slice(2,18),courtNames=Array.from({length:courts},(_,i)=>String(i+1)).join(", ");
    const fields={title:"Extra courts",startsAt:new Date().toISOString(),courtNames,format:"mlp",maxPlayers:"16"};
    const id=await create({...fields,invite:roster});
    await saveMlpTeamsAction(id,teamsOf(roster));
    const fd=new FormData();for(const [k,v] of Object.entries({...fields,sessionId:id}))fd.set(k,v);
    await expect(updateSessionAction({},fd)).rejects.toBeInstanceOf(Redirected);
    const copy=await loadCopySource(actor,id,true);
    expect(copy!.courts).toBe(courtNames);expect(copy!.teams).toHaveLength(4);
    const copied=await create({...fields,courtNames:copy!.courts,copyFrom:id,invite:copy!.players!});
    expect(await db().select().from(mlpTeams).where(eq(mlpTeams.sessionId,copied))).toHaveLength(4);
    await startSessionAction(id);await createMlpScheduleAction(id);
    expect((await updateSessionAction({},fd)).error).toBe(t("err.sessionStarted"));
    await reopenSessionAction(id);await startSessionAction(id);await createMlpScheduleAction(id);
    expect((await db().select().from(sessions).where(eq(sessions.id,id)))[0].courtCount).toBe(courts);
    expect(await db().select().from(matches).where(eq(matches.sessionId,id))).toHaveLength(24);
    await reopenSessionAction(id);
    for(const action of [createSessionAction,updateSessionAction]) {
      for(const invalid of [{format:"mlp",courtNames:"1,2,3"},{format:"mlp",courtNames:"1,2,3,4,5,6,7"},
        {format:"regular",courtNames},{format:"mlp",courtNames:"1,2,3,4,4"},{format:"mlp",maxPlayers:"28"}]) {
        const bad=new FormData();for(const [k,v] of Object.entries({...fields,sessionId:id,...invalid}))bad.set(k,v);
        expect((await action({},bad)).error).toBeTruthy();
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
    const base = { title: "Copied", startsAt: new Date().toISOString(), courtNames: "1, 2, 3, 4", format: "mlp", maxPlayers: "16" };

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
    const paired = await create({ title: "Copied pairs", startsAt: new Date().toISOString(), courtNames: "1, 2", format: "fixed",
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
    const fd = new FormData();
    for (const [k, v] of Object.entries({ sessionId: id, title: "Raised", startsAt: new Date().toISOString(), courtNames: "1, 2", format: "regular", maxPlayers: "6" })) fd.set(k, v);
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

    const fd = new FormData();
    for (const [k, v] of Object.entries({ title: "Bad invite", startsAt: new Date().toISOString(), courtNames: "1, 2", format: "regular", maxPlayers: "8" })) fd.set(k, v);
    fd.append("invite", ids[2]); fd.append("invite", randomUUID());
    expect(await createSessionAction({}, fd)).toEqual({ error: t("err.inviteUnknown") });
  }, 60000);

  it("v2.3: a coed regular round robin never puts two men against two women and still partners everyone once", async () => {
    actor = { id: organizer, role: "admin" };
    const roster = ids.slice(2, 10);
    const genderOf = new Map(roster.map((id, i) => [id, i < 4 ? "male" : "female"] as const));
    try {
      for (const [id, gender] of genderOf) await db().update(players).set({ gender }).where(eq(players.id, id));
      // The column defaults to balanced; this test is about the plain round robin.
      const id = await newSession({ format: "regular" }, roster);
      await generateAllRoundsAction(id, 7);
      await generateRoundAction(id);
      const games = await db().select().from(matches).where(eq(matches.sessionId, id));
      const robin = await db().select().from(rounds).where(eq(rounds.sessionId, id));
      expect(robin).toHaveLength(8);
      const team = (a: string, b: string) => (genderOf.get(a) === genderOf.get(b) ? genderOf.get(a) : "mixed");
      const indexOf = new Map(robin.map((r) => [r.id, r.index]));
      const violations = games
        .filter((g) => {
          const [ta, tb] = [team(g.a1, g.a2), team(g.b1, g.b2)];
          return ta !== "mixed" && tb !== "mixed" && ta !== tb;
        })
        .map((g) => `round ${indexOf.get(g.roundId!)}: ${team(g.a1, g.a2)} v ${team(g.b1, g.b2)}`);
      expect(violations).toEqual([]);
      // The first seven rounds are the whole-session draw: all 28 partnerships once.
      const firstSeven = new Set(robin.filter((r) => r.index <= 7).map((r) => r.id));
      const pairs = games.filter((g) => firstSeven.has(g.roundId!)).flatMap((g) => [[g.a1, g.a2], [g.b1, g.b2]].map((p) => [...p].sort().join("|")));
      expect(new Set(pairs).size).toBe(28);
      expect(pairs).toHaveLength(28);
    } finally {
      await db().update(players).set({ gender: "unspecified" }).where(inArray(players.id, roster));
    }
  }, 60000);

  it("v2.4: 'partner once, face twice' is the exact design on a one-gender night and the regular round robin on a mixed one", async () => {
    actor = { id: organizer, role: "admin" };
    const roster = ids.slice(2, 10);
    const pairKey = (a: string, b: string) => [a, b].sort().join("|");
    try {
      // Eight men: every pair partners once and faces each other twice.
      await db().update(players).set({ gender: "male" }).where(inArray(players.id, roster));
      const menNight = await newSession({ format: "opponent" }, roster);
      await generateAllRoundsAction(menNight, 7);
      const g1 = await db().select().from(matches).where(eq(matches.sessionId, menNight));
      expect(g1).toHaveLength(14);
      const partners = new Map<string, number>();
      const opponents = new Map<string, number>();
      for (const g of g1) {
        for (const [x, y] of [[g.a1, g.a2], [g.b1, g.b2]]) partners.set(pairKey(x, y), (partners.get(pairKey(x, y)) ?? 0) + 1);
        for (const a of [g.a1, g.a2]) for (const b of [g.b1, g.b2]) opponents.set(pairKey(a, b), (opponents.get(pairKey(a, b)) ?? 0) + 1);
      }
      expect(partners.size).toBe(28);
      expect([...partners.values()].every((c) => c === 1)).toBe(true);
      expect(opponents.size).toBe(28);
      expect([...opponents.values()].every((c) => c === 2)).toBe(true);

      // Four men and four women: the coed rule wins, as in the regular round robin.
      const genderOf = new Map(roster.map((id, i) => [id, i < 4 ? "male" : "female"] as const));
      for (const [id, gender] of genderOf) await db().update(players).set({ gender }).where(eq(players.id, id));
      const mixedNight = await newSession({ format: "opponent" }, roster);
      await generateAllRoundsAction(mixedNight, 7);
      const g2 = await db().select().from(matches).where(eq(matches.sessionId, mixedNight));
      const team = (a: string, b: string) => (genderOf.get(a) === genderOf.get(b) ? genderOf.get(a) : "mixed");
      const menVsWomen = g2.filter((g) => {
        const [ta, tb] = [team(g.a1, g.a2), team(g.b1, g.b2)];
        return ta !== "mixed" && tb !== "mixed" && ta !== tb;
      });
      expect(menVsWomen).toHaveLength(0);
      const p2 = g2.flatMap((g) => [pairKey(g.a1, g.a2), pairKey(g.b1, g.b2)]);
      expect(new Set(p2).size).toBe(28);
      expect(p2).toHaveLength(28);

      // The organizer may still ask for the exact design, with the fewest such
      // games it allows: 2 of 14.
      const exactly = async () => {
        const games = await db().select().from(matches).where(eq(matches.sessionId, mixedNight));
        const met = new Map<string, number>();
        for (const g of games) for (const a of [g.a1, g.a2]) for (const b of [g.b1, g.b2]) met.set(pairKey(a, b), (met.get(pairKey(a, b)) ?? 0) + 1);
        const clashes = games.filter((g) => {
          const [ta, tb] = [team(g.a1, g.a2), team(g.b1, g.b2)];
          return ta !== "mixed" && tb !== "mixed" && ta !== tb;
        }).length;
        return { games: games.length, clashes, everyoneTwice: met.size === 28 && [...met.values()].every((c) => c === 2) };
      };
      await rebuildMatchupsAction(mixedNight, 7, true);
      expect(await exactly()).toEqual({ games: 14, clashes: 2, everyoneTwice: true });
      await rebuildMatchupsAction(mixedNight, 7);
      expect((await exactly()).clashes).toBe(0);
      await rebuildMatchupsAction(mixedNight, 7, true);

      // Once a game has a score the whole night can't be redrawn: refused.
      const [scored] = await db().select().from(matches).where(eq(matches.sessionId, mixedNight)).limit(1);
      expect(await score(scored.id, 11, 7)).toEqual({});
      await expect(rebuildMatchupsAction(mixedNight, 7, true)).rejects.toThrow(t("err.exactGone"));
      expect(await score(scored.id, 0, 0)).toEqual({});

      // Nine rounds is what nine players were shown. One has left since, so the
      // eight here would get a different draw: refused, and nothing is deleted.
      await expect(rebuildMatchupsAction(mixedNight, 9, true)).rejects.toThrow(t("err.exactGone"));
      expect(await exactly()).toEqual({ games: 14, clashes: 2, everyoneTwice: true });

      // Seven players have no such design: refused, and the old draw survives.
      const gone = and(eq(signups.sessionId, mixedNight), eq(signups.playerId, roster[7]));
      await db().update(signups).set({ attended: false }).where(gone);
      await expect(rebuildMatchupsAction(mixedNight, 7, true)).rejects.toThrow(t("err.exactGone"));
      expect(await exactly()).toEqual({ games: 14, clashes: 2, everyoneTwice: true });
      const fresh = await newSession({ format: "opponent" }, roster.slice(0, 7));
      await expect(generateAllRoundsAction(fresh, 7, true)).rejects.toThrow(t("err.exactGone"));
      expect(await db().select().from(rounds).where(eq(rounds.sessionId, fresh))).toHaveLength(0);
    } finally {
      await db().update(players).set({ gender: "unspecified" }).where(inArray(players.id, roster));
    }
  }, 90000);

  it("tells the planner ratings on a gender-balanced night only, never on a regular one", async () => {
    actor = { id: organizer, role: "admin" };
    const told = vi.mocked(planPerfectSchedule);
    for (const [format, hasRatings] of [["regular", false], ["gender", true]] as const) {
      told.mockClear();
      await generateAllRoundsAction(await newSession({ format }, ids.slice(2, 10)), 7);
      expect(told).toHaveBeenCalledTimes(1);
      expect(told.mock.calls[0][3]!.genders).toHaveLength(8);
      expect(told.mock.calls[0][3]!.ratings !== undefined).toBe(hasRatings);
    }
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
