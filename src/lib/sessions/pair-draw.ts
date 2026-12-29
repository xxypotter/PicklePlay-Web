import { and, eq, inArray, isNotNull, sql } from "drizzle-orm";
import { matches, rounds, sessions, signups } from "@/lib/db/schema";
import type { Transaction } from "@/lib/db/transaction";
import { pairTimetable } from "@/lib/matchmaking/pair-games";
import { pairGameText, pairPlaces, playersOf } from "./lineup";

/**
 * Team vs team with fixed pairs: make the games match who is in which pair.
 *
 * Every game has its own place in the timetable. It is there as long as both its
 * pairs are complete, and played by whoever is in them now. Once it has a result
 * it stays the way it was played. So a pair that fills up late finds its games in
 * their places, a substitute is in all that is left for the pair, and nobody
 * else's game ever moves.
 *
 * Call it with the session locked. Returns how many games there are.
 */
export async function syncPairGames(db: Transaction, sessionId: string): Promise<number> {
  const [session] = await db
    .select({ courtCount: sessions.courtCount, groupPairs: sessions.groupPairs })
    .from(sessions)
    .where(eq(sessions.id, sessionId));
  const people = await db
    .select({ id: signups.playerId, side: signups.side, groupNo: signups.groupNo, seatNo: signups.seatNo })
    .from(signups)
    .where(and(eq(signups.sessionId, sessionId), eq(signups.state, "in"), isNotNull(signups.seatNo)));
  const roundRows = await db
    .select({ id: rounds.id, index: rounds.index })
    .from(rounds)
    .where(eq(rounds.sessionId, sessionId));
  const drawn = await db.select().from(matches).where(eq(matches.sessionId, sessionId));

  const groupPairs = session?.groupPairs ?? [];
  const places = pairPlaces(groupPairs, people);
  const roundIds = new Map(roundRows.map((r) => [r.index, r.id]));
  const byName = new Map(drawn.map((m) => [m.pairGame, m]));

  const gone: string[] = [];
  const missing: Array<{ index: number; game: Omit<typeof matches.$inferInsert, "roundId"> }> = [];
  let changed = false;

  for (const [r, round] of pairTimetable(groupPairs, session?.courtCount ?? 0).entries()) {
    for (const [court, game] of round.entries()) {
      const name = pairGameText(game);
      const there = byName.get(name);
      if (there && there.status !== "scheduled") continue;

      const four = playersOf(places, game);
      if (!four) {
        if (there) gone.push(there.id);
        continue;
      }
      const [a1, a2, b1, b2] = four.map((p) => p.id);
      if (!there) {
        missing.push({ index: r + 1, game: { sessionId, courtNo: court + 1, pairGame: name, a1, a2, b1, b2 } });
      } else if (there.a1 !== a1 || there.a2 !== a2 || there.b1 !== b1 || there.b2 !== b2) {
        await db.update(matches).set({ a1, a2, b1, b2 }).where(eq(matches.id, there.id));
        changed = true;
      }
    }
  }

  const newRounds = [...new Set(missing.map((m) => m.index))].filter((index) => !roundIds.has(index));
  if (newRounds.length > 0) {
    const inserted = await db
      .insert(rounds)
      .values(newRounds.map((index) => ({ sessionId, index, state: "active" as const })))
      .returning({ id: rounds.id, index: rounds.index });
    for (const r of inserted) roundIds.set(r.index, r.id);
  }
  if (missing.length > 0) {
    await db.insert(matches).values(missing.map(({ index, game }) => ({ ...game, roundId: roundIds.get(index)! })));
  }
  if (gone.length > 0) {
    await db.delete(matches).where(inArray(matches.id, gone));
    // A round is only there for its games.
    const left = new Set(drawn.filter((m) => !gone.includes(m.id)).map((m) => m.roundId));
    const empty = roundRows.filter((r) => !left.has(r.id) && !missing.some((m) => m.index === r.index));
    if (empty.length > 0) await db.delete(rounds).where(inArray(rounds.id, empty.map((r) => r.id)));
  }

  /*
   * Ratings are replayed by match time alone. So when somebody comes into a game,
   * all that is still to be played counts from now, each round a moment after the
   * one before. Left at the time of the draw, the games of a player who signed up
   * later would come before their first rating, which would then replace whatever
   * they had won or lost.
   */
  if (changed || missing.length > 0) {
    await db
      .update(matches)
      .set({
        playedAt: sql`now() + (select ${rounds.index} - 1 from ${rounds} where ${rounds.id} = ${matches.roundId}) * interval '1 millisecond'`,
      })
      .where(and(eq(matches.sessionId, sessionId), eq(matches.status, "scheduled")));
  }

  return drawn.length - gone.length + missing.length;
}
