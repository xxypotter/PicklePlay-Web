/**
 * Bridges the pure round generator to the database.
 *
 * Session history is rebuilt from the stored matches every time rather than
 * cached, for the same reason ratings are (§5.6): if an admin voids a match or
 * edits a round, the next round is generated from what actually happened.
 */
import { and, asc, desc, eq, ne } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { matches, players, playerStats, rounds, sessions, signups } from "@/lib/db/schema";
import { RATING } from "@/lib/rating/constants";
import { getT } from "@/lib/i18n/server";
import { Refusal } from "@/lib/refusal";
import {
  applyRound,
  emptyHistory,
  generateRound,
  type Format,
  type GenPlayer,
  type Round,
  type SessionHistory,
} from "./generator";
import { fixedRound } from "./fixed";
import { countViolations, mixedRoster, type Gender } from "./gender";
import { planOpponentBalanced } from "./opponent";
import { exactOnMixed } from "./plan";
import { planFixedPartnerRounds, planPerfectSchedule, scheduleInputs } from "./schedule";

const GENERATOR_FORMATS: Format[] = [
  "regular",
  "balanced",
  "fixed",
  "social",
  "gender",
  "custom",
  "manual",
];

/**
 * "king" was never implemented; fall back to balanced rather than lying.
 * The opponent balanced round robin plans whole sessions itself; a round added
 * on top of one is drawn like a regular round robin's, which reads the same
 * partner and opponent history.
 */
export function toGeneratorFormat(format: string): Format {
  if (format === "opponent") return "regular";
  return GENERATOR_FORMATS.includes(format as Format) ? (format as Format) : "balanced";
}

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
    // An unrated player still has to be placed somewhere; mid-scale is the
    // least-wrong guess and their first results correct it fast.
    rating: r.rating ?? RATING.DEFAULT_RATING,
  }));
}

/**
 * Replay this session's completed and scheduled matches into the history the
 * generator needs: who has partnered whom, who has faced whom, how many games
 * each player has had, and how often each has sat out.
 */
export async function buildSessionHistory(sessionId: string): Promise<SessionHistory> {
  const db = getDb();

  const [roundRows, matchRows, attending] = await Promise.all([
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
    getAttending(sessionId),
  ]);

  const present = new Set(attending.map((p) => p.id));
  let history = emptyHistory();

  for (const round of roundRows) {
    const inRound = matchRows.filter((m) => m.roundId === round.id);
    if (inRound.length === 0) continue;

    const played = new Set<string>();
    const courts = inRound.map((m, i) => {
      for (const id of [m.a1, m.a2, m.b1, m.b2]) played.add(id);
      return {
        courtNo: i + 1,
        teamA: [m.a1, m.a2] as [string, string],
        teamB: [m.b1, m.b2] as [string, string],
      };
    });

    const sittingOut = [...present].filter((id) => !played.has(id));
    history = applyRound(history, { courts, sittingOut });
  }

  return history;
}

/**
 * Build a whole session at once.
 *
 * A regular round robin promises that you partner everyone once, and that is a
 * property of the *schedule*, not of any single round — generating round by
 * round means round 4 can spend a partnership round 8 needed. So when we are
 * laying out a fresh session we solve for all of it together, and only fall
 * back to the round-at-a-time generator when no perfect draw exists (odd player
 * counts, more rounds than there are partnerships) or the search misses.
 *
 * `gender` is the same problem with one extra constraint, so it shares this
 * path. Anything else keeps the old one: for balanced or social play the whole
 * point is the per-round cost function, not partnership coverage.
 *
 * `exact` is the organizer's choice on a mixed "partner once, face twice"
 * night: draw the exact design, whose length they were shown and send back as
 * `roundCount`. If the players have changed and that is no longer the design,
 * or rounds already exist, it refuses; quietly drawing something else is not
 * what they chose.
 */
export async function createAllRounds(
  sessionId: string,
  roundCount: number,
  { exact = false }: { exact?: boolean } = {},
): Promise<{ rounds: number; perfect: boolean; genderViolations: number }> {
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

  const existing = await db
    .select({ index: rounds.index })
    .from(rounds)
    .where(eq(rounds.sessionId, sessionId))
    .limit(1);

  const attending = await getAttending(sessionId);
  if (attending.length < 4) throw new Refusal(t("err.needFourPresent"));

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

  if (format === "fixed" && existing.length === 0) {
    const pairs = pairsFrom(attending);
    if (pairs.length >= 2) {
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
        return { rounds: rows.length, perfect: true, genderViolations: 0 };
      }
    }
  }

  /*
   * "Partner once, face twice" (format `opponent`, contributed by Alec,
   * v2.4) solves the whole session in one go: partner everyone once and face
   * everyone twice where the player count and round count allow it, the most
   * even draw it can find where they don't. Rating-blind.
   *
   * On a roster where two men could face two women, facing everyone twice
   * forces some of those games (at least 2 of 14 with four men and four
   * women). Coed nights keep the v2.3 rule, so by default a mixed night falls
   * through and draws exactly like the regular round robin (toGeneratorFormat
   * maps this format to "regular"). The organizer can ask for the exact design
   * instead, seated so those games are as few as they can be. Only from a clean
   * slate, for the same reason as below; later rounds come from the generator.
   */
  const seatGenders = attending.map((p) => p.gender ?? "unspecified");
  const mixed = mixedRoster(seatGenders);
  const design = exact ? exactDrawFor(session, seatGenders, roundCount) : null;
  if (exact && (!design || existing.length > 0)) throw new Refusal(t("err.exactGone"));
  if (session.format === "opponent" && existing.length === 0 && (!mixed || design)) {
    const planned = planOpponentBalanced(
      attending.length,
      session.courtCount,
      roundCount,
      design ? { genders: seatGenders } : {},
    );
    if (planned && planned.rounds.length > 0) {
      await insertRounds(
        sessionId,
        planned.rounds.map((round) =>
          round.map(([a1, a2, b1, b2]) => [
            attending[a1].id,
            attending[a2].id,
            attending[b1].id,
            attending[b2].id,
          ] as [string, string, string, string]),
        ),
      );
      return {
        rounds: planned.rounds.length,
        perfect: planned.exact,
        genderViolations: countViolations(planned.rounds, seatGenders),
      };
    }
  }

  /*
   * Both round robins want the same whole-session draw, and since v2.3 both
   * hand the planner a gender per seat. That changes only which grouping of a
   * round's teams it settles on — the partnership decomposition, and so the
   * promise that you partner everyone once, is identical. Coed nights run as
   * the regular round robin had put two men against two women in 10 of 11
   * mixed sessions, and the men won 28 of 32 such games on a 0.18 rating edge.
   *
   * Only from a clean slate: bolting a solved schedule onto rounds that already
   * exist would ignore the partnerships those rounds already spent.
   */
  const inputs = format === "regular" || format === "gender" ? scheduleInputs(format, attending) : null;
  const plan =
    inputs && existing.length === 0
      ? planPerfectSchedule(attending.length, session.courtCount, roundCount, inputs)
      : null;

  /*
   * Where the rule and a complete rotation genuinely conflict — two women in a
   * full round robin must partner once, and then can only face two men — the
   * two formats choose differently. Gender-balanced gives up that partnership
   * and draws round by round with the rule hard. The regular round robin keeps
   * its promise and accepts that one game: the planner has already ranked every
   * draw by violations first, so what remains is the arithmetic minimum.
   */
  if (!plan || (format === "gender" && countViolations(plan, seatGenders) > 0)) {
    for (let i = 0; i < roundCount; i++) await createNextRound(sessionId);
    return { rounds: roundCount, perfect: false, genderViolations: 0 };
  }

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

  return {
    rounds: plan.length,
    perfect: true,
    genderViolations: countViolations(plan, seatGenders),
  };
}

/**
 * The exact draw, if it is still the one the organizer was shown. A design's
 * length goes up with the number of players, so a length that no longer fits
 * means somebody joined or left since, and the number of games they were
 * quoted is not the number they would get.
 */
const exactDrawFor = (session: { format: string; courtCount: number }, genders: Gender[], rounds: number) => {
  const design = session.format === "opponent" ? exactOnMixed(genders, session.courtCount) : null;
  return design?.rounds === rounds ? design : null;
};

/** Whether createAllRounds would accept `exact` right now. Asked before a rebuild deletes the old draw. */
export async function canDrawExact(sessionId: string, roundCount: number): Promise<boolean> {
  const [session] = await getDb()
    .select({ courtCount: sessions.courtCount, format: sessions.format })
    .from(sessions)
    .where(eq(sessions.id, sessionId))
    .limit(1);
  if (!session) return false;
  const attending = await getAttending(sessionId);
  return exactDrawFor(session, attending.map((p) => p.gender ?? "unspecified"), roundCount) !== null;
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

/** Persist a planned schedule as rounds of scheduled matches. */
async function insertRounds(
  sessionId: string,
  plan: Array<Array<[string, string, string, string]>>,
): Promise<void> {
  const db = getDb();
  for (const [i, round] of plan.entries()) {
    const inserted = await db
      .insert(rounds)
      .values({ sessionId, index: i + 1, state: "active" })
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
      })),
    );
  }
}

/** Generate the next round and persist it as scheduled matches. */
export async function createNextRound(sessionId: string): Promise<{
  round: Round;
  roundIndex: number;
}> {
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

  const attending = await getAttending(sessionId);
  if (attending.length < 4) {
    throw new Refusal(t("err.needFourPresent"));
  }

  const history = await buildSessionHistory(sessionId);
  const round = session.format === "fixed" ? fixedRound(attending, session.courtCount, history) : generateRound(attending, session.courtCount, history, {
    format: toGeneratorFormat(session.format),
  });
  // A round with no courts is not a round. Fixed partners gets here with fewer
  // than two pairs; nothing else can, but an empty row is never worth storing.
  if (round.courts.length === 0) {
    throw new Refusal(t(session.format === "fixed" ? "err.needTwoPairs" : "err.needFourPresent"));
  }

  const last = await db
    .select({ index: rounds.index })
    .from(rounds)
    .where(eq(rounds.sessionId, sessionId))
    .orderBy(desc(rounds.index))
    .limit(1);

  const roundIndex = (last[0]?.index ?? 0) + 1;

  const inserted = await db
    .insert(rounds)
    .values({ sessionId, index: roundIndex, state: "active" })
    .returning({ id: rounds.id });

  const roundId = inserted[0].id;

  if (round.courts.length > 0) {
    await db.insert(matches).values(
      round.courts.map((c) => ({
        sessionId,
        roundId,
        courtNo: c.courtNo,
        a1: c.teamA[0],
        a2: c.teamA[1],
        b1: c.teamB[0],
        b2: c.teamB[1],
        status: "scheduled" as const,
      })),
    );
  }

  return { round, roundIndex };
}
