/**
 * Bridges the pure round generator to the database.
 *
 * Session history is rebuilt from the stored matches every time rather than
 * cached, for the same reason ratings are (§5.6): if an admin voids a match or
 * edits a round, the next round is generated from what actually happened.
 */
import { and, asc, desc, eq, inArray, ne } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { getDb, type schema } from "@/lib/db";
import { matches, players, playerStats, rounds, sessions, signups } from "@/lib/db/schema";
import { inTransaction, lockSession, type Transaction } from "@/lib/db/transaction";
import { RATING } from "@/lib/rating/constants";
import { getT } from "@/lib/i18n/server";
import type { T } from "@/lib/i18n/translate";
import { Refusal } from "@/lib/refusal";
import {
  generateRound,
  historyOf,
  type Format,
  type Games,
  type GenPlayer,
  type Round,
  type SessionHistory,
} from "./generator";
import { fixedRound } from "./fixed";
import { teamSizes, versusCourts } from "./plan";
import { countViolations } from "./gender";
import { planOpponent } from "./opponent";
import { planRegular } from "./regular";
import { planFixedPartnerRounds, planPerfectSchedule } from "./schedule";
import { planVersus } from "./versus";

const GENERATOR_FORMATS: Format[] = [
  "regular",
  "balanced",
  "fixed",
  "social",
  "gender",
  "custom",
  "manual",
];

/** "king" was never implemented; fall back to balanced rather than lying. */
export function toGeneratorFormat(format: string): Format {
  return GENERATOR_FORMATS.includes(format as Format) ? (format as Format) : "balanced";
}

/**
 * The formats that promise something about the whole night: partner everyone
 * once (regular), face nobody more than twice as well ("partner once, face
 * twice", contributed by Alec, v2.4), or meet everyone on the other team (team
 * vs team, v2.6). A round drawn on its own can spend what a later one needs, so
 * these draw however many rounds are wanted together, on top of whatever has
 * been played: a new night, a rebuild and one more round.
 */
type NightPlanner = (
  players: GenPlayer[],
  courtCount: number,
  rounds: number,
  history: SessionHistory,
  random?: () => number,
  /** On a rebuild, the rounds about to be replaced. */
  unplayed?: Games[],
) => Round[];

const NIGHT_PLANNERS: Partial<Record<string, NightPlanner>> = {
  regular: planRegular,
  opponent: planOpponent,
  versus: planVersus,
};

export interface AttendingPlayer extends GenPlayer {
  username: string;
  /** Who they are fixed with, for a fixed-partner session. */
  partnerId: string | null;
}

/** Everyone marked present, with the rating the generator should balance on. */
export async function getAttending(sessionId: string): Promise<AttendingPlayer[]> {
  const rows = await getDb()
    .select({
      id: signups.playerId,
      username: players.username,
      rating: playerStats.rating,
      gender: players.gender,
      partnerId: signups.partnerId,
      side: signups.side,
    })
    .from(signups)
    .innerJoin(players, eq(players.id, signups.playerId))
    .leftJoin(playerStats, eq(playerStats.playerId, signups.playerId))
    .where(
      and(
        eq(signups.sessionId, sessionId),
        eq(signups.state, "in"),
        eq(signups.attended, true),
      ),
    )
    .orderBy(asc(signups.createdAt));

  return rows.map((r) => ({
    id: r.id,
    username: r.username,
    gender: r.gender,
    partnerId: r.partnerId,
    side: r.side,
    // An unrated player still has to be placed somewhere; mid-scale is the
    // least-wrong guess and their first results correct it fast.
    rating: r.rating ?? RATING.DEFAULT_RATING,
  }));
}

/** Every round of a session in order, as its completed and scheduled games. */
async function drawnRounds(sessionId: string): Promise<Array<{ id: string; games: Games }>> {
  const db = getDb();

  const [roundRows, matchRows] = await Promise.all([
    db
      .select({ id: rounds.id, index: rounds.index })
      .from(rounds)
      .where(eq(rounds.sessionId, sessionId))
      .orderBy(asc(rounds.index)),
    db
      .select({
        roundId: matches.roundId,
        a1: matches.a1,
        a2: matches.a2,
        b1: matches.b1,
        b2: matches.b2,
      })
      .from(matches)
      .where(and(eq(matches.sessionId, sessionId), ne(matches.status, "void"))),
  ]);

  return roundRows.map(({ id }) => ({
    id,
    games: matchRows
      .filter((m) => m.roundId === id)
      .map((m) => [m.a1, m.a2, m.b1, m.b2] as Games[number]),
  }));
}

/**
 * The history the generator needs, from this session's completed and scheduled
 * matches: who has partnered whom, who has faced whom, how many games each
 * player has had, and how often each has sat out.
 */
export async function buildSessionHistory(sessionId: string): Promise<SessionHistory> {
  const [drawn, attending] = await Promise.all([drawnRounds(sessionId), getAttending(sessionId)]);
  return historyOf(drawn.map((r) => r.games), attending.map((p) => p.id));
}

/**
 * Draw `roundCount` rounds: a whole night, or on a rebuild the rest of one, in
 * place of the `unplayed` rounds.
 *
 * The night planners above and fixed partners solve them together. `gender`
 * does too, from a clean slate only, and draws a round at a time when its rule
 * and a complete rotation conflict. For balanced or social play a round at a
 * time is the whole idea: the point is each round's cost, not coverage.
 */
export async function createAllRounds(
  sessionId: string,
  roundCount: number,
  unplayed: string[] = [],
): Promise<void> {
  const t = await getT();
  const db = getDb();

  const found = await db
    .select({ courtCount: sessions.courtCount, format: sessions.format })
    .from(sessions)
    .where(eq(sessions.id, sessionId))
    .limit(1);

  const session = found[0];
  if (!session) throw new Refusal(t("err.sessionGone"));
  if (session.format === "mlp") throw new Refusal(t("mlp.error.setup"));
  if (session.format === "swiss") throw new Refusal(t("swiss.error.managed"));
  if (session.format === "versus_pairs") throw new Refusal(t("pairs.managed"));

  const attending = await getAttending(sessionId);
  if (attending.length < 4) throw new Refusal(t("err.needFourPresent"));
  if (session.format === "versus") requireTeams(t, attending);

  const planNight = NIGHT_PLANNERS[session.format];
  if (planNight) {
    const drawn = await drawnRounds(sessionId);
    const [kept, replaced] = [false, true].map((gone) =>
      drawn.filter((r) => unplayed.includes(r.id) === gone).map((r) => r.games),
    );
    const history = historyOf(kept, attending.map((p) => p.id));
    const planned = planNight(attending, session.courtCount, roundCount, history, undefined, replaced);
    // Working that out can take a few seconds, so nothing is thrown away until
    // it's done, and then the old rounds and the new ones change places at once.
    await inTransaction(async (tx) => {
      await discardUnplayed(tx, sessionId, unplayed, t("err.rebuildScored"));
      if (session.format === "versus") await requireSameTeams(t, tx, sessionId, attending);
      await insertRounds(sessionId, planned.map(asMatches), await nextRoundIndex(sessionId, tx), tx);
    });
    return;
  }

  const format = toGeneratorFormat(session.format);

  /*
   * Fixed partners is a different problem once the pairs are known: partners
   * stop being something to solve for, so what's left is a round robin between
   * teams. Anyone the organizer didn't pair simply doesn't play — pairing is
   * the whole point of the format, and quietly inventing a partner for them
   * would be a worse surprise than leaving them out.
   */
  // Fixed partners plays pairs, so it needs two of them, not four players.
  // Without this the generator returned no courts and the rounds were stored
  // empty — "7 rounds" of nothing.
  if (format === "fixed" && pairsFrom(attending).length < 2) throw new Refusal(t("err.needTwoPairs"));

  if (unplayed.length > 0) {
    await inTransaction((tx) => discardUnplayed(tx, sessionId, unplayed, t("err.rebuildScored")));
  }
  const nextIndex = await nextRoundIndex(sessionId);

  if (format === "fixed" && nextIndex === 1) {
    const pairs = pairsFrom(attending);
    const rows = planFixedPartnerRounds(pairs.length, session.courtCount, roundCount);
    if (rows) {
      await insertRounds(
        sessionId,
        rows.map((round) =>
          round.map(([a, b]) => [
            pairs[a][0].id,
            pairs[a][1].id,
            pairs[b][0].id,
            pairs[b][1].id,
          ] as [string, string, string, string]),
        ),
      );
      return;
    }
  }

  /*
   * Gender-balanced: partner everyone once, never two men against two women,
   * and even teams where neither is at stake. Only from a clean slate: bolting
   * a solved schedule onto rounds that already exist would ignore the
   * partnerships those rounds already spent.
   */
  if (format === "gender" && nextIndex === 1) {
    const genders = attending.map((p) => p.gender ?? "unspecified");
    const plan = planPerfectSchedule(attending.length, session.courtCount, roundCount, {
      genders,
      ratings: attending.map((p) => p.rating),
    });
    // Two women in a complete rotation must partner once, and then can only
    // face two men. This format gives up that partnership rather than the rule,
    // and drawing round by round holds the rule hard.
    if (plan && countViolations(plan, genders) === 0) {
      await insertRounds(
        sessionId,
        plan.map((round) =>
          round.map(([a1, a2, b1, b2]) => [
            attending[a1].id,
            attending[a2].id,
            attending[b1].id,
            attending[b2].id,
          ] as [string, string, string, string]),
        ),
      );
      return;
    }
  }

  for (let i = 0; i < roundCount; i++) await createNextRound(sessionId);
}

/**
 * The fixed pairs among the players present, each listed once.
 *
 * Both signup rows point at each other, so walking the list would otherwise
 * yield every pair twice; the `id <` test keeps the first sighting only.
 * Anyone unpaired, or paired with someone who didn't turn up, is dropped.
 */
function pairsFrom(attending: AttendingPlayer[]): Array<[AttendingPlayer, AttendingPlayer]> {
  const present = new Map(attending.map((p) => [p.id, p]));
  const pairs: Array<[AttendingPlayer, AttendingPlayer]> = [];
  for (const p of attending) {
    if (!p.partnerId || p.id >= p.partnerId) continue;
    const partner = present.get(p.partnerId);
    if (partner?.partnerId === p.id) pairs.push([p, partner]);
  }
  return pairs;
}

/**
 * Team vs team needs everyone here on a team and two on each. Somebody without
 * one is asked about, because leaving them out would go unnoticed.
 */
function requireTeams(t: T, attending: AttendingPlayer[]): void {
  if (attending.some((p) => !p.side)) throw new Refusal(t("versus.needTeam"));
  if (versusCourts(teamSizes(attending), 1) < 1) throw new Refusal(t("versus.needTwoEach"));
}

/**
 * Somebody moved to the other team while the rounds were being worked out would
 * have games for the team they just left. The session is locked by now, so what
 * this reads stays true until the rounds are in.
 */
async function requireSameTeams(
  t: T,
  tx: Transaction,
  sessionId: string,
  drawnFor: AttendingPlayer[],
): Promise<void> {
  const now = await tx
    .select({ id: signups.playerId, side: signups.side })
    .from(signups)
    .where(eq(signups.sessionId, sessionId));
  const sides = new Map(now.map((p) => [p.id, p.side]));
  if (drawnFor.some((p) => sides.get(p.id) !== p.side)) throw new Refusal(t("err.actionFailed"));
}

/** What the ordinary client and a transaction have in common. */
type Db = PgDatabase<PgQueryResultHKT, typeof schema>;

/**
 * Take rounds nobody has played off the schedule. Refused if one of them has
 * been scored since the organizer looked: a result is never thrown away.
 */
async function discardUnplayed(
  tx: Transaction,
  sessionId: string,
  roundIds: string[],
  scored: string,
): Promise<void> {
  await lockSession(tx, sessionId);
  if (roundIds.length === 0) return;
  const settled = await tx
    .select({ id: matches.id })
    .from(matches)
    .where(and(inArray(matches.roundId, roundIds), ne(matches.status, "scheduled")))
    .limit(1);
  if (settled.length > 0) throw new Refusal(scored);

  // Matches first: `matches.round_id` is ON DELETE SET NULL, so dropping the
  // round alone would leave its matches orphaned and still countable.
  await tx.delete(matches).where(inArray(matches.roundId, roundIds));
  await tx.delete(rounds).where(inArray(rounds.id, roundIds));
}

/** Where the next round goes: after the last one there is. */
async function nextRoundIndex(sessionId: string, db: Db = getDb()): Promise<number> {
  const last = await db
    .select({ index: rounds.index })
    .from(rounds)
    .where(eq(rounds.sessionId, sessionId))
    .orderBy(desc(rounds.index))
    .limit(1);
  return (last[0]?.index ?? 0) + 1;
}

const asMatches = (round: Round): Games =>
  round.courts.map(({ teamA, teamB }) => [...teamA, ...teamB]);

/**
 * Persist a planned schedule as rounds of scheduled matches.
 *
 * Ratings are replayed by match time alone, so each round is a moment later than
 * the one before. With one time for the whole draw, which game counted first was
 * up to the database.
 */
async function insertRounds(
  sessionId: string,
  plan: Games[],
  firstIndex = 1,
  db: Db = getDb(),
): Promise<void> {
  const drawnAt = Date.now();
  for (const [i, round] of plan.entries()) {
    const inserted = await db
      .insert(rounds)
      .values({ sessionId, index: firstIndex + i, state: "active" })
      .returning({ id: rounds.id });

    await db.insert(matches).values(
      round.map(([a1, a2, b1, b2], court) => ({
        sessionId,
        roundId: inserted[0].id,
        courtNo: court + 1,
        a1,
        a2,
        b1,
        b2,
        status: "scheduled" as const,
        playedAt: new Date(drawnAt + i),
      })),
    );
  }
}

/** Generate the next round and persist it as scheduled matches. */
export async function createNextRound(sessionId: string): Promise<void> {
  const t = await getT();
  const db = getDb();

  const found = await db
    .select({ courtCount: sessions.courtCount, format: sessions.format })
    .from(sessions)
    .where(eq(sessions.id, sessionId))
    .limit(1);

  const session = found[0];
  if (!session) throw new Refusal(t("err.sessionGone"));
  if (session.format === "mlp") throw new Refusal(t("mlp.error.setup"));
  if (session.format === "swiss") throw new Refusal(t("swiss.error.managed"));
  if (session.format === "versus_pairs") throw new Refusal(t("pairs.managed"));

  const attending = await getAttending(sessionId);
  if (attending.length < 4) {
    throw new Refusal(t("err.needFourPresent"));
  }
  if (session.format === "versus") requireTeams(t, attending);

  const history = await buildSessionHistory(sessionId);
  const planNight = NIGHT_PLANNERS[session.format];
  const round = planNight
    ? planNight(attending, session.courtCount, 1, history)[0]
    : session.format === "fixed"
      ? fixedRound(attending, session.courtCount, history)
      : generateRound(attending, session.courtCount, history, {
          format: toGeneratorFormat(session.format),
        });
  // A round with no courts is not a round. Fixed partners gets here with fewer
  // than two pairs; nothing else can, but an empty row is never worth storing.
  if (round.courts.length === 0) {
    throw new Refusal(t(session.format === "fixed" ? "err.needTwoPairs" : "err.needFourPresent"));
  }

  await insertRounds(sessionId, [asMatches(round)], await nextRoundIndex(sessionId));
}
