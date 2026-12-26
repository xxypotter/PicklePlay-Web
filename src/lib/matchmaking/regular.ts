/**
 * Regular round robin: partner with everyone once.
 *
 * That is the only rule (the owner's definition, 2026-12-26). Who you face is
 * luck, and so is the order your partners come in. Ratings, men and women, and
 * meeting the same opponent again are other formats' business. Games and rests
 * are shared out evenly, as in every format.
 *
 * The rule belongs to the night, not to a round: a round picked without looking
 * ahead can leave a later one with nobody who hasn't partnered yet. So the rest
 * of the rotation is solved together, on top of whatever has been played, and
 * the first rounds of it are the ones asked for. A new night, a short one, a
 * rebuild after somebody turns up late and one more round are all the same
 * question.
 *
 * Pure, like the generator it builds on.
 */
import {
  applyRound,
  emptyHistory,
  generateRound,
  pairKey,
  selectSeated,
  shuffle,
  type GenPlayer,
  type Round,
  type SessionHistory,
} from "./generator";
import { MAX_ROUNDS, roundsThatFit, seatsFor } from "./plan";

/** Starting over is cheap. A few restarts nearly always do; this is a ceiling. */
const RESTARTS = 500;
/** And the ceiling once the rounds asked for are found and only spare ones are missing. */
const SPARE_RESTARTS = 50;
/** Who rests can decide whether a round works out, so try a few choices first. */
const REST_TRIES = 8;
/** Pairs tried before a round is called stuck, so an awkward one can't run on. */
const PAIRING_STEPS = 5_000;
/** Pairs tried in the whole draw. Only a crowd arriving mid-night gets near it. */
const DRAW_STEPS = 1_000_000;

export function planRegular(
  players: GenPlayer[],
  courtCount: number,
  rounds: number,
  history: SessionHistory = emptyHistory(),
  random: () => number = Math.random,
): Round[] {
  const planned: Round[] = [];
  const budget = { steps: DRAW_STEPS };
  let soFar = history;

  while (planned.length < rounds) {
    const fresh = newPartnerRounds(players, courtCount, rounds - planned.length, soFar, random, budget);
    // Too few new partnerships left to fill a round: play one with as few
    // repeats as possible, then look again.
    const next =
      fresh.length > 0
        ? fresh
        : [generateRound(players, courtCount, soFar, { format: "regular", random })];
    for (const round of next) {
      planned.push(round);
      soFar = applyRound(soFar, round);
    }
  }

  return planned;
}

/**
 * Up to `rounds` rounds made only of the partnerships used least so far: the
 * unused ones on a new night, and once everyone has partnered everyone, a second
 * time round.
 *
 * They are the start of the longest such run it can find. Stopping at `rounds`
 * would leave a round added later with whatever partnerships happen to be over.
 */
function newPartnerRounds(
  players: GenPlayer[],
  courtCount: number,
  rounds: number,
  history: SessionHistory,
  random: () => number,
  budget: { steps: number },
): Round[] {
  const seats = seatsFor(players.length, courtCount);
  if (seats <= 0) return [];

  const uses = new Map<string, number>();
  players.forEach((a, i) => {
    for (const b of players.slice(i + 1)) {
      const k = pairKey(a.id, b.id);
      uses.set(k, history.partnerCounts[k] ?? 0);
    }
  });
  const least = Math.min(...uses.values());
  const open = new Set([...uses].filter(([, n]) => n === least).map(([k]) => k));
  const spare = players.map((a) => players.map((b) => (open.has(pairKey(a.id, b.id)) ? 1 : 0)));
  const most = Math.min(Math.max(rounds, MAX_ROUNDS), roundsThatFit(spare, seats, 1));

  let best: Round[] = [];
  for (let attempt = 0; attempt < RESTARTS && best.length < most && budget.steps > 0; attempt++) {
    if (best.length >= rounds && attempt >= SPARE_RESTARTS) break;
    const left = new Set(open);
    const run: Round[] = [];
    let soFar = history;
    while (run.length < most) {
      const round = dealRound(players, seats, left, soFar, random, budget);
      if (!round) break;
      run.push(round);
      soFar = applyRound(soFar, round);
      for (const { teamA, teamB } of round.courts) {
        left.delete(pairKey(...teamA));
        left.delete(pairKey(...teamB));
      }
    }
    if (run.length > best.length) best = run;
  }
  return best.slice(0, rounds);
}

/** One round using only the partnerships in `left`, or null if it can't be done. */
function dealRound(
  players: GenPlayer[],
  seats: number,
  left: Set<string>,
  history: SessionHistory,
  random: () => number,
  budget: { steps: number },
): Round | null {
  for (let tries = 0; tries < REST_TRIES; tries++) {
    const { seated, sittingOut } = selectSeated(players, seats, history, random);
    const teams = pairUp(shuffle(seated.map((p) => p.id), random), left, budget);
    if (!teams) continue;

    // The teams are settled. Which two meet, and on which court, is a shuffle.
    const dealt = shuffle(teams, random);
    return {
      courts: Array.from({ length: seats / 4 }, (_, i) => ({
        courtNo: i + 1,
        teamA: dealt[2 * i],
        teamB: dealt[2 * i + 1],
      })),
      sittingOut: sittingOut.map((p) => p.id),
    };
  }
  return null;
}

/** Split these players into teams from `left` alone, backtracking out of dead ends. */
function pairUp(
  ids: string[],
  left: Set<string>,
  budget: { steps: number },
): Array<[string, string]> | null {
  const teams: Array<[string, string]> = [];
  const taken = new Set<string>();
  let steps = PAIRING_STEPS;

  const place = (): boolean => {
    const next = ids.find((id) => !taken.has(id));
    if (next === undefined) return true;
    taken.add(next);
    for (const other of ids) {
      if (taken.has(other) || !left.has(pairKey(next, other))) continue;
      budget.steps--;
      if (--steps < 0) break;
      taken.add(other);
      teams.push([next, other]);
      if (place()) return true;
      teams.pop();
      taken.delete(other);
    }
    taken.delete(next);
    return false;
  };

  return place() ? teams : null;
}
