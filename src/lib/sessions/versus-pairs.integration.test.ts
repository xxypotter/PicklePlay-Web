/** Explicit opt-in. Never runs against production. Uses real DB/actions, mocked request identity only. */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { config } from "dotenv";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { auditLog, matches, players, rounds, sessions, signups } from "@/lib/db/schema";
import { makeT } from "@/lib/i18n/translate";
import type { Actor } from "@/lib/auth/policy";
import { addPlayerAction, createSessionAction, removePlayerAction, rsvpAction, setSeatAction, setSideAction } from "./actions";
import { loadCopySource } from "./copy-source";
import { updateSessionAction } from "./edit-actions";
import { pairPlaces, pairRowsFrom, type Seat } from "./lineup";
import { createManualRoundAction, createPairGamesAction, discardRoundAction, generateAllRoundsAction, generateRoundAction, rebuildMatchupsAction, reopenSessionAction, restoreMatchAction, saveScoreAction, startSessionAction, voidMatchAction } from "./play-actions";
import { getAllRounds } from "./queries";

let actor: Actor;
class Redirected extends Error { constructor(public url: string) { super(url); } }
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => { throw new Redirected(url); },
  notFound: () => { throw new Error("notFound"); },
}));
vi.mock("@/lib/auth/permissions", () => ({ requireLogin: async () => actor, requireAdmin: async () => actor, requireSuperAdmin: async () => actor }));
vi.mock("@/lib/i18n/server", () => ({ getT: async () => makeT("en") }));

describe.skipIf(process.env.RUN_DEV_INTEGRATION !== "1")("team vs team with fixed pairs", () => {
  const ids: string[] = Array.from({ length: 18 }, () => randomUUID());
  const [organizer, admin, ...people] = ids;
  const made: string[] = [];
  let verified = false;
  const t = makeT("en");
  const db = () => getDb();

  const formOf = (fields: Record<string, string | string[]>) => {
    const fd = new FormData();
    for (const [k, v] of Object.entries(fields)) for (const x of [v].flat()) fd.append(k, x);
    return fd;
  };
  const event = (fields: Record<string, string | string[]> = {}) => ({
    title: "Red vs Blue", startsAt: new Date(Date.now() + 9 * 86400e3).toISOString(), courtNames: ["1", "2", "3"],
    format: "versus_pairs", teamNames: ["Red", "Blue"], groupPairs: ["2", "1"], ...fields,
  });
  const create = async (fields: Record<string, string | string[]>) => {
    try { await createSessionAction({}, formOf(fields)); } catch (e) {
      if (e instanceof Redirected) { const id = e.url.split("/").pop()!; made.push(id); return id; }
      throw e;
    }
    throw new Error("Create did not redirect");
  };
  const at = (side: 1 | 2, group: number, seat: number): Seat => ({ side, group, seat });
  /** Two pairs in Group A and one in Group B: team 1 takes the first six people, team 2 the next six. */
  const SEATS: Seat[] = ([1, 2] as const).flatMap((side) => [
    ...[1, 2, 3, 4].map((n) => at(side, 1, n)), ...[1, 2].map((n) => at(side, 2, n)),
  ]);
  const seatAll = async (id: string, except: number[] = []) => {
    for (const [i, seat] of SEATS.entries()) if (!except.includes(i)) await setSeatAction(id, seat, people[i], null);
  };
  const sessionOf = async (id: string) => (await db().select().from(sessions).where(eq(sessions.id, id)))[0];
  const signupOf = async (id: string, player: string) =>
    (await db().select().from(signups).where(and(eq(signups.sessionId, id), eq(signups.playerId, player))))[0];
  const seatOf = async (id: string, player: string) => {
    const s = await signupOf(id, player);
    return s && [s.side, s.groupNo, s.seatNo];
  };
  const gamesIn = (id: string) =>
    db().select({ round: rounds.index, court: matches.courtNo, id: matches.id, roundId: matches.roundId, pair: matches.pairGame, status: matches.status, at: matches.playedAt,
      one: sql<string>`${matches.a1}||','||${matches.a2}`, two: sql<string>`${matches.b1}||','||${matches.b2}` })
      .from(matches).innerJoin(rounds, eq(rounds.id, matches.roundId))
      .where(eq(matches.sessionId, id)).orderBy(asc(rounds.index), asc(matches.courtNo));
  /** The timetable of this event on three courts: "round.court pairs". */
  const PLACES = ["1.1 A1-A1", "1.2 A2-A2", "1.3 B1-B1", "2.1 A1-A2", "2.2 A2-A1"];
  const placesOf = (games: Awaited<ReturnType<typeof gamesIn>>) => games.map((g) => `${g.round}.${g.court} ${g.pair}`);
  const roundsIn = async (id: string) =>
    (await db().select().from(rounds).where(eq(rounds.sessionId, id)).orderBy(asc(rounds.index))).map((r) => r.index);
  const score = (matchId: string, a: number, b: number) =>
    saveScoreAction({}, formOf({ matchId, scoreA: String(a), scoreB: String(b) }));
  const as = (id: string, role: Actor["role"] = "player") => { actor = { id, role }; };

  beforeAll(async () => {
    config({ path: ".env.local", quiet: true });
    if (new URL(process.env.DATABASE_URL!).pathname !== "/pickleplay_dev") throw new Error("Development DB required");
    const probe = await getDb().execute<{ name: string }>(sql`select current_database() as name`);
    if (probe.rows[0]?.name !== "pickleplay_dev") throw new Error("Development DB required");
    verified = true;
    await db().insert(players).values(ids.map((pid, i) => ({ id: pid, username: `v26pairs_${pid}`, usernameLower: `v26pairs_${pid}`,
      pinHash: "disabled-test-only", role: i === 0 ? "superadmin" as const : i === 1 ? "admin" as const : "player" as const })));
  }, 30000);
  beforeEach(() => as(organizer, "superadmin"));
  afterAll(async () => {
    if (!verified) return;
    if (made.length) await db().delete(sessions).where(inArray(sessions.id, made));
    await db().delete(auditLog).where(inArray(auditLog.actorId, ids));
    await db().delete(players).where(inArray(players.id, ids));
  }, 30000);

  it("asks for the pairs, and works out the players from them", async () => {
    for (const groupPairs of [[], ["0", "1"], ["9", "0"], ["2", "x"]]) {
      expect((await createSessionAction({}, formOf(event({ groupPairs })))).error).toBe(t("err.groupPairs"));
    }
    const session = await sessionOf(await create(event({ maxPlayers: "99" })));
    expect([session.groupPairs, session.maxPlayers, session.courtCount, session.teamNames]).toEqual([[2, 1], 12, 3, ["Red", "Blue"]]);
    // Another format has no groups, whatever the form still sends.
    const plain = await sessionOf(await create(event({ format: "regular", maxPlayers: "8" })));
    expect([plain.groupPairs, plain.maxPlayers]).toEqual([null, 8]);
  }, 60000);

  it("is a super admin's to create, to turn a session into and to copy", async () => {
    const refused = { error: t("err.pickFormat"), field: "format" };
    const source = await create(event());
    await db().update(sessions).set({ status: "closed" }).where(eq(sessions.id, source));
    expect((await loadCopySource(actor, source, true))?.format).toBe("versus_pairs");

    as(admin, "admin");
    const id = await create(event({ format: "regular", maxPlayers: "12" }));
    for (const format of ["versus", "versus_pairs"]) {
      const fields = event({ format, maxPlayers: "12" });
      expect(await createSessionAction({}, formOf(fields))).toEqual(refused);
      expect(await updateSessionAction({}, formOf({ ...fields, sessionId: id }))).toEqual(refused);
    }
    expect((await sessionOf(id)).format).toBe("regular");
    await expect(updateSessionAction({}, formOf({ ...event({ format: "fixed", maxPlayers: "12" }), sessionId: id }))).rejects.toBeInstanceOf(Redirected);
    expect(await loadCopySource(actor, source, true)).toBeNull();
  }, 60000);

  it("fills seats one by one, and never puts two players in one", async () => {
    const id = await create(event());
    const [ana, ben, cat] = people;
    await setSeatAction(id, at(1, 1, 1), ana, null); // not signed up yet: this signs them up
    expect(await signupOf(id, ana)).toMatchObject({ state: "in", side: 1, groupNo: 1, seatNo: 1, addedByOrganizer: true });

    await expect(setSeatAction(id, at(1, 1, 1), ben, null)).rejects.toThrow(t("pairs.changed")); // seen as open on another phone
    await expect(setSeatAction(id, at(1, 1, 5), ben, null)).rejects.toThrow(t("err.actionFailed")); // Group A has two pairs
    await expect(setSeatAction(id, at(1, 1, 1), randomUUID(), ana)).rejects.toThrow(t("err.inviteUnknown"));
    expect(await seatOf(id, ana)).toEqual([1, 1, 1]);

    await setSeatAction(id, at(1, 1, 1), ben, ana); // Ben instead; Ana stays signed up
    await setSeatAction(id, at(2, 2, 2), ana, null);
    await setSeatAction(id, at(1, 1, 2), ana, null); // and can move across, leaving that seat open
    expect([await seatOf(id, ana), await seatOf(id, ben)]).toEqual([[1, 1, 2], [1, 1, 1]]);
    await setSeatAction(id, at(1, 1, 2), ben, ana); // both have a seat: the two swap
    expect([await seatOf(id, ana), await seatOf(id, ben)]).toEqual([[1, 1, 1], [1, 1, 2]]);
    await setSeatAction(id, at(1, 1, 2), ana, ben);
    await setSeatAction(id, at(1, 1, 2), null, ana);
    expect(await seatOf(id, ana)).toEqual([null, null, null]);

    as(cat);
    await rsvpAction(id, true);
    expect(await seatOf(id, cat)).toEqual([null, null, null]);
    await expect(setSeatAction(id, at(1, 1, 2), cat, null)).rejects.toThrow(t("err.notOrganizer"));
    as(ben);
    await rsvpAction(id, false); // before the draw anyone can still leave, and the seat is open again
    as(organizer, "superadmin");
    await setSeatAction(id, at(1, 1, 1), cat, null);
    expect(await seatOf(id, cat)).toEqual([1, 1, 1]);
  }, 60000);

  it("draws every game between complete pairs, and a late pair finds its game in its place", async () => {
    const id = await create(event());
    await expect(createPairGamesAction(id)).rejects.toThrow(t("err.startFirst"));
    await startSessionAction(id);
    await expect(createPairGamesAction(id)).rejects.toThrow(t("pairs.needBoth"));
    await seatAll(id, [11]); // team 2's only pair in Group B is one short
    expect(await gamesIn(id)).toEqual([]); // nothing is drawn before the organizer says so
    await createPairGamesAction(id);
    const before = await gamesIn(id);
    expect(placesOf(before)).toEqual(PLACES.filter((p) => !p.includes("B1")));
    const seated = Object.fromEntries(([1, 2] as const).flatMap((side) => [1, 2].map((n) =>
      [`${side}A${n}`, [people[(side - 1) * 6 + 2 * n - 2], people[(side - 1) * 6 + 2 * n - 1]].join()])));
    for (const g of before) {
      const [one, two] = g.pair!.split("-");
      expect([g.one, g.two]).toEqual([seated[`1${one}`], seated[`2${two}`]]);
    }
    await createPairGamesAction(id); // a second tap changes nothing
    expect(await gamesIn(id)).toEqual(before);

    // Nothing but the pairs makes or takes games.
    for (const act of [
      () => generateRoundAction(id), () => generateAllRoundsAction(id, 3), () => rebuildMatchupsAction(id, 3),
      () => discardRoundAction(id, before[0].roundId!), () => createManualRoundAction(id, [[people[0], people[1], people[6], people[7]]]),
    ]) await expect(act()).rejects.toThrow(t("pairs.managed"));

    // Round 1 is under way when the last player turns up. Everybody else's games stay put.
    expect(await score(before[0].id, 11, 4)).toEqual({});
    await setSeatAction(id, SEATS[11], people[11], null);
    const after = await gamesIn(id);
    expect(placesOf(after)).toEqual(PLACES);
    const timeless = ({ at, ...game }: (typeof after)[number]) => { void at; return game; };
    expect(after.filter((g) => g.pair !== "B1-B1").map(timeless))
      .toEqual(before.map((g) => timeless(g.id === before[0].id ? { ...g, status: "completed" } : g)));

    // Ratings are replayed by time. Each round is later than the one before, and what is left comes
    // after the last player signed up: before that, their first rating would undo what they win or lose.
    const since = (from: (typeof after)[number], games: typeof after) => games.map((g) => g.at.getTime() - from.at.getTime());
    expect(since(before[0], before)).toEqual([0, 0, 1, 1]);
    const [played, ...left] = after;
    expect(played.at).toEqual(before[0].at);
    expect(since(left[0], left)).toEqual([0, 0, 1, 1]);
    expect(left[0].at.getTime()).toBeGreaterThan(before.at(-1)!.at.getTime());
  }, 120000);

  it("takes a pair's unplayed games off while it is short of a player, and brings them back in place", async () => {
    const id = await create(event());
    await seatAll(id);
    await startSessionAction(id);
    await createPairGamesAction(id);
    const all = await gamesIn(id);
    expect(placesOf(all)).toEqual(PLACES);
    expect(await score(all[0].id, 11, 7)).toEqual({}); // A1-A1

    await setSeatAction(id, SEATS[0], null, people[0]); // somebody of team 1's A1 is hurt
    expect(placesOf(await gamesIn(id))).toEqual(PLACES.filter((p) => p !== "2.1 A1-A2"));
    await setSeatAction(id, SEATS[2], null, people[2]); // and of A2: that was all there is in round 2
    expect(placesOf(await gamesIn(id))).toEqual(["1.1 A1-A1", "1.3 B1-B1"]);
    expect(await roundsIn(id)).toEqual([1]);

    await setSeatAction(id, SEATS[2], people[2], null);
    await setSeatAction(id, SEATS[0], people[12], null);
    const back = await gamesIn(id);
    expect(placesOf(back)).toEqual(PLACES);
    expect(await roundsIn(id)).toEqual([1, 2]);
    expect(back.find((g) => g.pair === "A1-A1")).toEqual({ ...all[0], status: "completed" });
    expect(back.find((g) => g.pair === "A1-A2")!.one).toBe([people[12], people[1]].join());
  }, 120000);

  it("a substitute takes over the games still to play, and the pair keeps its record", async () => {
    const id = await create(event());
    await seatAll(id);
    await startSessionAction(id);
    await createPairGamesAction(id);
    const [ana, ben] = people, sub = people[12];
    const played = (await gamesIn(id)).find((g) => g.one === [ana, ben].join())!;
    expect(await score(played.id, 11, 3)).toEqual({});

    // Ana has a game left, so she can't just go: that is for the organizer to sort out.
    as(ana);
    await expect(rsvpAction(id, false)).rejects.toThrow(t("pairs.hasToStay"));
    as(organizer, "superadmin");
    await expect(removePlayerAction(id, ana)).rejects.toThrow(t("pairs.hasToStay"));

    await setSeatAction(id, SEATS[0], sub, ana);
    const own = (await gamesIn(id)).filter((g) => g.pair!.startsWith("A1-"));
    expect(own.map((g) => [g.status, g.one]).sort()).toEqual([["completed", [ana, ben].join()], ["scheduled", [sub, ben].join()]]);
    expect(await score(own.find((g) => g.status === "scheduled")!.id, 9, 11)).toEqual({});

    const roster = await db().select({ playerId: signups.playerId, username: signups.playerId, side: signups.side, groupNo: signups.groupNo, seatNo: signups.seatNo })
      .from(signups).where(eq(signups.sessionId, id));
    const table = pairRowsFrom(await getAllRounds(id, ["1", "2", "3"]), 1, pairPlaces([2, 1], roster), new Map());
    const row = table.find((r) => r.pair?.side === 1 && r.pair.name === "A1")!;
    expect([row.wins, row.losses, row.players.map((p) => p.id)]).toEqual([1, 1, [sub, ben]]);

    // Replaced, she is free to go, and what she played stays.
    as(ana);
    await rsvpAction(id, false);
    expect(await signupOf(id, ana)).toBeUndefined();
    expect((await gamesIn(id)).find((g) => g.id === played.id)!.one).toBe([ana, ben].join());
  }, 120000);

  it("puts right a mix-up that is only noticed after the first scores", async () => {
    const id = await create(event());
    await seatAll(id);
    await startSessionAction(id);
    await createPairGamesAction(id);
    const [ana, ben, cat, dan] = people, eve = people[6], name = async (who: string) =>
      (await db().select().from(players).where(eq(players.id, who)))[0].username;
    const game = async (pair: string) => (await gamesIn(id)).find((g) => g.pair === pair)!;
    const a1 = await game("A1-A1");
    expect(await score(a1.id, 11, 3)).toEqual({});

    // Ana and Cat should have been the other way round: they swap, and so do their games to come.
    await setSeatAction(id, SEATS[0], cat, ana);
    expect([await seatOf(id, ana), await seatOf(id, cat)]).toEqual([[1, 1, 3], [1, 1, 1]]);
    expect([(await game("A1-A2")).one, (await game("A2-A2")).one]).toEqual([[cat, ben].join(), [ana, dan].join()]);
    expect((await game("A1-A1")).one).toBe([ana, ben].join());
    // It was Cat who played that one too. Clearing the score puts it right.
    expect(await score(a1.id, 0, 0)).toEqual({});
    expect(await game("A1-A1")).toMatchObject({ id: a1.id, status: "scheduled", one: [cat, ben].join() });

    // Across the net only for somebody who hasn't played: a win for one team can't turn into one for the other.
    await setSeatAction(id, SEATS[0], eve, cat);
    expect([await seatOf(id, eve), await seatOf(id, cat)]).toEqual([[1, 1, 1], [2, 1, 1]]);
    await setSeatAction(id, SEATS[0], cat, eve);
    expect(await score(a1.id, 11, 3)).toEqual({});
    await expect(setSeatAction(id, SEATS[2], eve, ana)).rejects.toThrow(t("pairs.otherTeam", { name: await name(eve) }));
    await expect(setSeatAction(id, SEATS[7], ben, people[7])).rejects.toThrow(t("pairs.otherTeam", { name: await name(ben) }));
    await voidMatchAction(a1.id); // voided, it can still be put back
    await expect(setSeatAction(id, SEATS[7], ben, people[7])).rejects.toThrow(t("pairs.otherTeam", { name: await name(ben) }));
    await restoreMatchAction(a1.id);
    expect(placesOf(await gamesIn(id))).toEqual(PLACES);
  }, 120000);

  it("a score cleared after the event stays with the four who played it", async () => {
    const id = await create(event());
    await seatAll(id);
    await startSessionAction(id);
    await createPairGamesAction(id);
    const [ana, ben, cat, dan] = people;
    const game = async (pair: string) => (await gamesIn(id)).find((g) => g.pair === pair)!;
    const [one, two] = [await game("A1-A1"), await game("A2-A2")];
    for (const g of [one, two]) expect(await score(g.id, 11, 3)).toEqual({});
    await setSeatAction(id, SEATS[0], null, ana); // nobody takes over from Ana
    await setSeatAction(id, SEATS[2], people[12], cat); // somebody does from Cat
    await db().update(sessions).set({ status: "closed" }).where(eq(sessions.id, id));

    // Nobody can be moved any more, so a game lost now, or handed on, couldn't be put right.
    for (const g of [one, two]) expect(await score(g.id, 0, 0)).toEqual({});
    expect(await game("A1-A1")).toEqual({ ...one, status: "scheduled" });
    expect(await game("A2-A2")).toEqual({ ...two, status: "scheduled", one: [cat, dan].join() });
    expect(await score(one.id, 3, 11)).toEqual({});
    expect(await game("A1-A1")).toMatchObject({ status: "completed", one: [ana, ben].join() });
  }, 120000);

  it("goes back to setup with everyone in their seat, as long as nothing is scored", async () => {
    const id = await create(event());
    await seatAll(id);
    await startSessionAction(id);
    await createPairGamesAction(id);
    await reopenSessionAction(id);
    expect([(await sessionOf(id)).status, (await gamesIn(id)).length, await seatOf(id, people[0])]).toEqual(["open", 0, [1, 1, 1]]);

    // Fewer pairs: whoever sat in the pair that is gone has none, and everyone is still in.
    const edit = { ...event(), sessionId: id };
    await expect(updateSessionAction({}, formOf({ ...edit, groupPairs: ["1", "1"] }))).rejects.toBeInstanceOf(Redirected);
    expect([(await sessionOf(id)).groupPairs, (await sessionOf(id)).maxPlayers]).toEqual([[1, 1], 12]);
    await startSessionAction(id);
    await createPairGamesAction(id);
    expect((await gamesIn(id)).map((g) => g.pair).sort()).toEqual(["A1-A1", "B1-B1"]);

    // As plain team vs team they stay on their team, and moving somebody across takes nobody's seat.
    await reopenSessionAction(id);
    await expect(updateSessionAction({}, formOf({ ...edit, format: "versus", maxPlayers: "12" }))).rejects.toBeInstanceOf(Redirected);
    expect((await sessionOf(id)).groupPairs).toBeNull();
    await setSideAction(id, people[0], 2);
    expect(await seatOf(id, people[0])).toEqual([2, null, null]);
  }, 120000);

  it("a copy brings everyone in their seat, before the event has been played too", async () => {
    const source = await create(event());
    await seatAll(source);
    await addPlayerAction(source, people[13]);
    const copy = (await loadCopySource(actor, source, true))!;
    expect([copy.format, copy.groupPairs, copy.testCopy, copy.keepDate, copy.players!.length]).toEqual(["versus_pairs", [2, 1], true, true, 13]);
    expect((await loadCopySource(actor, source, false))?.seats).toBeUndefined();

    const id = await create(event({ invite: copy.players!, copyFrom: source }));
    for (const [i, s] of SEATS.entries()) expect(await seatOf(id, people[i])).toEqual([s.side, s.group, s.seat]);
    const smaller = await create(event({ invite: copy.players!, copyFrom: source, groupPairs: ["1", "0"] }));
    expect([await seatOf(smaller, people[0]), await seatOf(smaller, people[2])]).toEqual([[1, 1, 1], [null, null, null]]);

    // Replaced, but still signed up, and before everyone else: the pairs come along all the same.
    await setSeatAction(source, SEATS[0], people[13], people[0]);
    const substituted = (await loadCopySource(actor, source, true))!;
    const withSub = await create(event({ invite: substituted.players!, copyFrom: source }));
    expect(await seatOf(withSub, people[13])).toEqual([1, 1, 1]);
    expect(await signupOf(withSub, people[0])).toMatchObject({ state: "waitlist", seatNo: null });

    await db().update(sessions).set({ status: "closed" }).where(eq(sessions.id, source));
    const again = (await loadCopySource(actor, source, true))!;
    expect([again.testCopy, again.keepDate]).toEqual([undefined, undefined]);
  }, 120000);

  it("only a super admin makes a session private or public again, and only from a form that asks", async () => {
    const id = await create(event());
    const edit = (more: Record<string, string>) => updateSessionAction({}, formOf({ ...event(), sessionId: id, ...more }));
    const isPrivate = async () => (await sessionOf(id)).isPrivate;
    as(organizer, "admin"); // no longer a super admin, but still the organizer
    await expect(edit({ asksPrivate: "true", isPrivate: "on" })).rejects.toBeInstanceOf(Redirected);
    expect([await isPrivate(), (await sessionOf(id)).format]).toEqual([false, "versus_pairs"]);
    as(organizer, "superadmin");
    await expect(edit({ asksPrivate: "true", isPrivate: "on" })).rejects.toBeInstanceOf(Redirected);
    expect(await isPrivate()).toBe(true);
    await expect(edit({})).rejects.toBeInstanceOf(Redirected);
    expect(await isPrivate()).toBe(true);
    await expect(edit({ asksPrivate: "true" })).rejects.toBeInstanceOf(Redirected);
    expect(await isPrivate()).toBe(false);
  }, 60000);
});
