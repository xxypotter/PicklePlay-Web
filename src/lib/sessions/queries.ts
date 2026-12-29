import { and, asc, eq, inArray } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { matches, mlpTies, players, ratingEvents, rounds, swissPlayoffGames } from "@/lib/db/schema";
import { playoffLabel } from "@/lib/swiss/labels";
import type { PlayoffKind } from "@/lib/swiss/engine";
import { getT } from "@/lib/i18n/server";
import type { T } from "@/lib/i18n/translate";
import { courtTitle } from "./courts";
import { pairNamesOf } from "./lineup";

/** Courts are stored by index; the name comes from the session. */
export function courtLabel(t: T, courtNames: string[], courtNo: number | null): string {
  if (courtNo === null) return t("session.courtOne");
  return courtTitle(t, courtNames[courtNo - 1] ?? courtNo);
}

export interface RoundPlayer {
  id: string;
  username: string;
  avatar: string | null;
}

export interface RoundMatch {
  id: string;
  courtNo: number | null;
  courtLabel: string;
  teamA: RoundPlayer[];
  teamB: RoundPlayer[];
  scoreA: number | null;
  scoreB: number | null;
  completed: boolean;
  /**
   * Taken out of the record but kept. Shown struck through rather than hidden:
   * a match that silently disappears is indistinguishable from one that was
   * never created, and the people who played it remember playing it.
   */
  voided: boolean;
  /**
   * What this match is, when it is not just another round-robin game —
   * "Semi-final 1", "Gold final". Derived from the round's stage and the court
   * order rather than stored, so the bracket has exactly one description.
   */
  stageLabel: string | null;
  /** Drawn beyond the last court: it starts on whichever court frees up first. */
  waiting?: boolean;
  /** Team vs team with fixed pairs: what the two pairs are called, like ["A1", "A3"]. */
  pairs?: [string, string] | null;
}

export interface CurrentRound {
  id: string;
  index: number;
  matches: RoundMatch[];
  /** `robin` unless this is part of a fixed-partner medal round. */
  stage: "robin" | "semifinal" | "final";
  /** A heading that replaces the stage's own — "Playoffs · round 1" on a Swiss night. */
  title?: string | null;
}

/**
 * Every round of a session, oldest first, with names resolved.
 *
 * Used by the player-facing session page and the admin play console alike, so
 * the two can never disagree about who is on which court.
 */
export async function getAllRounds(
  sessionId: string,
  courtNames: string[],
  locale?: string | null,
  /**
   * Swiss only: a round can hold more games than courts, drawn past the last
   * one, and those games wait for whichever court frees up first. Elsewhere a
   * court number beyond the names keeps its plain number.
   */
  options: { waitingBeyondCourts?: boolean } = {},
): Promise<CurrentRound[]> {
  const t = await getT(locale);
  const db = getDb();

  const [roundRows, matchRows] = await Promise.all([
    db
      .select({ id: rounds.id, index: rounds.index, stage: rounds.stage })
      .from(rounds)
      .where(eq(rounds.sessionId, sessionId))
      .orderBy(asc(rounds.index)),
    db
      .select({
        id: matches.id,
        roundId: matches.roundId,
        courtNo: matches.courtNo,
        mlpGame: matches.mlpGame,
        pairGame: matches.pairGame,
        mixedCrossed: mlpTies.mixedCrossed,
        swissKind: swissPlayoffGames.kind,
        swissPlace: swissPlayoffGames.place,
        swissLeg: swissPlayoffGames.leg,
        a1: matches.a1,
        a2: matches.a2,
        b1: matches.b1,
        b2: matches.b2,
        scoreA: matches.scoreA,
        scoreB: matches.scoreB,
        status: matches.status,
      })
      .from(matches)
      .leftJoin(mlpTies, eq(mlpTies.id, matches.mlpTieId))
      .leftJoin(swissPlayoffGames, eq(swissPlayoffGames.matchId, matches.id))
      .where(eq(matches.sessionId, sessionId))
      .orderBy(asc(matches.courtNo)),
  ]);

  if (roundRows.length === 0) return [];

  const ids = new Set<string>();
  for (const r of matchRows) for (const id of [r.a1, r.a2, r.b1, r.b2]) ids.add(id);

  const nameRows = ids.size
    ? await db
        .select({ id: players.id, username: players.username, avatar: players.avatar })
        .from(players)
        .where(inArray(players.id, [...ids]))
    : [];
  // One object for each player, whatever the number of games: the page sends an
  // object once, and a photo with every game made each refresh many times bigger.
  const byId = new Map<string, RoundPlayer>(nameRows.map((n) => [n.id, n]));
  const person = (id: string): RoundPlayer => byId.get(id) ?? { id, username: "?", avatar: null };

  /*
   * Court order is the bracket order: the first semi-final is the one the top
   * seed is in, and gold sits on court one because that is where the two
   * winners come from. Both are set when the round is built.
   */
  const stageLabel = (
    stage: "robin" | "semifinal" | "final",
    position: number,
  ): string | null => {
    if (stage === "semifinal") return t("match.semifinal", { index: position + 1 });
    if (stage === "final") return t(position === 0 ? "match.gold" : "match.bronze");
    return null;
  };

  return roundRows.map((round, nth) => {
    const inRound = matchRows.filter((m) => m.roundId === round.id);
    const swissPlayoff = inRound.some((m) => m.swissKind);
    return {
    id: round.id,
    // Its place in the list, not the stored index: that has gaps once a round in
    // the middle is removed, and a night then read "Round 8" first. With fixed
    // pairs on two teams it is the round of the timetable everybody has seen.
    index: inRound.some((m) => m.pairGame) ? round.index : nth + 1,
    stage: round.stage,
    title: swissPlayoff ? t("swiss.playoffRound", { n: round.stage === "semifinal" ? 1 : 2 }) : null,
    matches: inRound
      .map((r, position) => {
        const waiting = !!options.waitingBeyondCourts && courtNames.length > 0 && (r.courtNo ?? 0) > courtNames.length;
        return {
        id: r.id,
        stageLabel: r.mlpGame ? t(r.mixedCrossed && r.mlpGame==="mixed1" ? "mlp.mixed1Crossed" :
          r.mixedCrossed && r.mlpGame==="mixed2" ? "mlp.mixed2Crossed" :
          `mlp.game.${r.mlpGame as "women"|"men"|"mixed1"|"mixed2"}`)
          : r.swissKind ? playoffLabel(t, r.swissKind as PlayoffKind, r.swissPlace!, r.swissLeg!)
          : stageLabel(round.stage, position),
        courtNo: r.courtNo,
        courtLabel: waiting ? t("schedule.nextCourt") : courtLabel(t, courtNames, r.courtNo),
        waiting,
        pairs: r.pairGame ? pairNamesOf(r.pairGame) : null,
        teamA: [person(r.a1), person(r.a2)],
        teamB: [person(r.b1), person(r.b2)],
        scoreA: r.scoreA,
        scoreB: r.scoreB,
        completed: r.status === "completed",
        voided: r.status === "void",
        };
      }),
    };
  });
}

export interface StandingRow {
  playerId: string;
  username: string;
  avatar: string | null;
  wins: number;
  losses: number;
  pointsFor: number;
  pointsAgainst: number;
  /** Rating movement from this session alone; null if the session is unrated. */
  ratingDelta: number | null;
}

/**
 * Standings for *this session only*.
 *
 * Mid-session the global leaderboard is the wrong thing to look at — nobody
 * cares about their all-time rating while a night is in progress, they care who
 * is winning tonight. Computed from the session's completed matches rather than
 * from player_stats, which is cumulative.
 */
export async function getSessionStandings(sessionId: string): Promise<StandingRow[]> {
  const db = getDb();

  const rows = await db
    .select({
      a1: matches.a1,
      a2: matches.a2,
      b1: matches.b1,
      b2: matches.b2,
      scoreA: matches.scoreA,
      scoreB: matches.scoreB,
      id: matches.id,
    })
    .from(matches)
    .where(and(eq(matches.sessionId, sessionId), eq(matches.status, "completed")));

  if (rows.length === 0) return [];

  const deltaRows = await db
    .select({ playerId: ratingEvents.playerId, delta: ratingEvents.delta })
    .from(ratingEvents)
    .where(
      inArray(
        ratingEvents.matchId,
        rows.map((r) => r.id),
      ),
    );

  const deltaBy = new Map<string, number>();
  for (const d of deltaRows) {
    deltaBy.set(d.playerId, (deltaBy.get(d.playerId) ?? 0) + d.delta);
  }

  const table = new Map<string, Omit<StandingRow, "username" | "avatar">>();
  const bump = (id: string) => {
    let row = table.get(id);
    if (!row) {
      row = { playerId: id, wins: 0, losses: 0, pointsFor: 0, pointsAgainst: 0, ratingDelta: null };
      table.set(id, row);
    }
    return row;
  };

  for (const m of rows) {
    if (m.scoreA === null || m.scoreB === null) continue;
    const aWon = m.scoreA > m.scoreB;
    for (const [ids, mineScore, theirScore, won] of [
      [[m.a1, m.a2], m.scoreA, m.scoreB, aWon],
      [[m.b1, m.b2], m.scoreB, m.scoreA, !aWon],
    ] as const) {
      for (const id of ids) {
        const row = bump(id);
        if (won) row.wins += 1;
        else row.losses += 1;
        row.pointsFor += mineScore;
        row.pointsAgainst += theirScore;
      }
    }
  }

  const nameRows = await db
    .select({ id: players.id, username: players.username, avatar: players.avatar })
    .from(players)
    .where(inArray(players.id, [...table.keys()]));
  const byId = new Map(nameRows.map((n) => [n.id, n]));

  return [...table.values()]
    .map((r) => ({
      ...r,
      username: byId.get(r.playerId)?.username ?? "?",
      avatar: byId.get(r.playerId)?.avatar ?? null,
      ratingDelta: deltaBy.get(r.playerId) ?? null,
    }))
    .sort(
      (x, y) =>
        y.wins - x.wins ||
        y.pointsFor - y.pointsAgainst - (x.pointsFor - x.pointsAgainst) ||
        x.username.localeCompare(y.username),
    );
}
