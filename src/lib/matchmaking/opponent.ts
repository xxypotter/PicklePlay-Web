/**
 * Partner once, face twice (contributed by Alec as the "opponent balanced
 * round robin").
 *
 * Nobody partners the same person twice or faces the same person more than
 * twice, whoever is playing. The ideal is every pair of players partnering
 * exactly once and facing each other exactly twice. That design is a *whist
 * tournament*. Counting shows when it can exist: n players have C(n,2) pairs,
 * every game spends two partnerships, so C(n,2) must be even, which is n ≡ 0 or
 * 1 (mod 4). Each game also creates four opponent meetings, 4 · C(n,2)/2 =
 * 2 · C(n,2), so "twice each" is exactly what the game count allows. For every
 * such n from 4 to 24 a design exists, and the small tables below build one.
 *
 * The counts in between (6, 7, 10, 11, …) can't have everyone meet exactly
 * twice, but a table of their own keeps both limits. A night a round or two
 * short of the design is cut from it. For any other round count the planner
 * searches for the most even schedule: games split evenly first, then no partner
 * twice, then opponent counts as close to each other as possible. That search
 * can miss, and then the night is cut from the design too. So a new night keeps
 * both limits at every length up to the design's.
 *
 * A night already under way is harder, because what has been played can't be
 * moved. `planOpponent` says what happens then.
 *
 * Seeded and index-based, like ./schedule.ts. `planOpponent` at the end is the
 * one the app calls, with players in and rounds out.
 */
import { matchViolates, type Gender } from "./gender";
import {
  applyRound,
  emptyHistory,
  pairKey,
  type Games,
  type GenPlayer,
  type Round,
  type SessionHistory,
} from "./generator";
import type { PlannedMatch, PlannedRound } from "./schedule";

const INF = -1;

/**
 * One starting round per player count. Every other round is this one shifted
 * by a group element: Z_q for the cyclic ones, Z_3 × Z_3 for nine players.
 * INF is a fixed extra player who stays put under the shift, for n ≡ 0 mod 4.
 *
 * Found by exhaustive search and checked by opponent.test.ts. Nine players
 * have no cyclic design over Z_9, which is why they get the other group.
 */
const BASES: Record<number, { group: "cyclic" | "z3z3"; q: number; games: number[][] }> = {
  4: { group: "cyclic", q: 3, games: [[INF, 0, 1, 2]] },
  5: { group: "cyclic", q: 5, games: [[1, 4, 2, 3]] },
  8: { group: "cyclic", q: 7, games: [[INF, 0, 1, 3], [2, 6, 4, 5]] },
  // Elements of Z_3 × Z_3 written as 3a + b.
  9: { group: "z3z3", q: 9, games: [[1, 2, 3, 6], [4, 8, 5, 7]] },
  12: { group: "cyclic", q: 11, games: [[INF, 0, 1, 3], [2, 9, 6, 7], [4, 10, 5, 8]] },
  13: { group: "cyclic", q: 13, games: [[1, 4, 2, 7], [3, 12, 6, 8], [5, 11, 9, 10]] },
  16: {
    group: "cyclic",
    q: 15,
    games: [[INF, 0, 1, 2], [3, 6, 9, 11], [4, 13, 8, 12], [5, 10, 7, 14]],
  },
  17: {
    group: "cyclic",
    q: 17,
    games: [[1, 2, 3, 8], [4, 15, 10, 12], [5, 9, 6, 13], [7, 16, 11, 14]],
  },
  20: {
    group: "cyclic",
    q: 19,
    games: [[INF, 0, 1, 2], [3, 5, 9, 15], [4, 14, 12, 17], [6, 18, 10, 13], [7, 11, 8, 16]],
  },
  21: {
    group: "cyclic",
    q: 21,
    games: [[1, 2, 3, 6], [4, 13, 12, 19], [5, 9, 14, 16], [7, 20, 11, 17], [8, 18, 10, 15]],
  },
  24: {
    group: "cyclic",
    q: 23,
    games: [
      [INF, 0, 1, 2], [3, 5, 7, 17], [4, 12, 18, 22],
      [6, 20, 10, 13], [8, 19, 11, 16], [9, 15, 14, 21],
    ],
  },
};

/**
 * The same idea for the counts with no whist tournament: n rounds, each the one
 * below shifted by one more, with as many full courts as n players fill.
 *
 * The teams in a starting round all sit a different distance apart (mod n, and
 * never exactly half way round), so no partnership ever comes back, and no
 * distance is opposed more than twice, so neither does a third meeting. Every
 * distance is opposed at least once, so everybody meets. Found by random search and checked by opponent.test.ts.
 */
const NEAR_BASES: Record<number, number[][]> = {
  6: [[0, 1, 2, 4]],
  7: [[0, 1, 2, 4]],
  10: [[0, 1, 3, 5], [2, 8, 6, 9]],
  11: [[0, 1, 2, 4], [3, 7, 6, 9]],
  14: [[0, 1, 2, 6], [3, 12, 7, 9], [4, 10, 8, 11]],
  15: [[0, 1, 2, 4], [3, 6, 9, 13], [5, 11, 7, 12]],
  18: [[0, 1, 2, 8], [3, 6, 7, 15], [5, 10, 13, 17], [9, 16, 12, 14]],
  19: [[0, 1, 2, 4], [3, 7, 14, 17], [5, 16, 10, 15], [6, 12, 8, 18]],
  22: [[0, 1, 2, 6], [3, 12, 9, 16], [4, 14, 7, 15], [5, 8, 13, 18], [11, 17, 19, 21]],
  23: [[0, 1, 2, 4], [3, 13, 10, 17], [6, 14, 12, 21], [8, 11, 16, 22], [9, 20, 15, 19]],
};

/** Can every pair partner once and oppose twice with this many players? */
export function whistPossible(playerCount: number): boolean {
  return playerCount >= 4 && (playerCount % 4 === 0 || playerCount % 4 === 1);
}

/**
 * The full design as rounds where everyone but at most one player is on
 * court: n − 1 rounds for n ≡ 0 (mod 4), n rounds with one rest each for
 * n ≡ 1. Seats are 0..n−1. Null when no table covers this count.
 */
export function whistRounds(playerCount: number): PlannedRound[] | null {
  const base = BASES[playerCount];
  if (!base) return null;
  const { q, group } = base;
  const shift = (x: number, t: number): number => {
    if (x === INF) return q; // the fixed player takes the last seat
    if (group === "cyclic") return (x + t) % q;
    const a = (Math.floor(x / 3) + Math.floor(t / 3)) % 3;
    const b = ((x % 3) + (t % 3)) % 3;
    return a * 3 + b;
  };
  const rounds: PlannedRound[] = [];
  for (let t = 0; t < q; t++) {
    rounds.push(base.games.map((g) => g.map((x) => shift(x, t)) as PlannedMatch));
  }
  return rounds;
}

/** The longest night that keeps both limits: the whist design, or the nearest thing to it. */
export function designRounds(playerCount: number): PlannedRound[] | null {
  const near = NEAR_BASES[playerCount];
  if (!near) return whistRounds(playerCount);
  return Array.from({ length: playerCount }, (_, t) =>
    near.map((g) => g.map((x) => (x + t) % playerCount) as PlannedMatch),
  );
}

/** Rounds the whole design takes on these courts: the longest night sure to keep both limits. */
export function designLength(playerCount: number, courtCount: number): number | null {
  const design = designRounds(playerCount);
  const courts = courtsUsed(playerCount, courtCount);
  return design && courts > 0 ? Math.ceil(design.flat().length / courts) : null;
}

/** Games in the full design: half of C(n,2). */
export function whistGameCount(playerCount: number): number {
  return (playerCount * (playerCount - 1)) / 4;
}

/** Courts actually used per round. */
function courtsUsed(playerCount: number, courtCount: number): number {
  return Math.max(0, Math.min(courtCount, Math.floor(playerCount / 4)));
}

/**
 * Rounds the full design takes on these courts, or null when no design
 * exists for this many players. When the courts can't seat a whole design
 * round at once, games are packed so every round but possibly the last is full.
 */
export function whistRoundCount(playerCount: number, courtCount: number): number | null {
  if (!whistPossible(playerCount) || !BASES[playerCount]) return null;
  const c = courtsUsed(playerCount, courtCount);
  if (c === 0) return null;
  return Math.ceil(whistGameCount(playerCount) / c);
}

function shuffled<T>(items: readonly T[], random: () => number): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** mulberry32: a fixed seed gives the same search, and so the same answer, every time. */
function seeded(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Restarts for coedSeats. At 80 it matched an exhaustive search on every split up to 17 players. */
const COED_RESTARTS = 80;

/**
 * Which seats of the design the men and the women should take on a mixed night.
 *
 * The design fixes who partners and who faces whom by seat, so seating is the
 * only freedom left, and it decides how many games put two men against two
 * women: with eight of each, anywhere from 6 to 11 of the 60. Fewer is better
 * and costs the format nothing, so this finds a seating with the fewest, by
 * swapping a man and a woman for as long as it helps, from many starting points.
 */
export function coedSeats(genders: readonly Gender[]): { seats: Gender[]; clashes: number } | null {
  const n = genders.length;
  const games = designRounds(n)?.flat();
  if (!games) return null;

  const gamesOf: PlannedMatch[][] = Array.from({ length: n }, () => []);
  for (const g of games) for (const p of g) gamesOf[p].push(g);
  const random = seeded(n);
  const clash = (seats: Gender[], g: PlannedMatch) =>
    matchViolates(seats[g[0]], seats[g[1]], seats[g[2]], seats[g[3]]) ? 1 : 0;
  // Clashes in the games either seat plays in, a game holding both counted once.
  const around = (seats: Gender[], i: number, j: number) =>
    gamesOf[i].reduce((sum, g) => sum + clash(seats, g), 0) +
    gamesOf[j].reduce((sum, g) => sum + (g.includes(i) ? 0 : clash(seats, g)), 0);

  let best: { seats: Gender[]; clashes: number } | null = null;
  for (let attempt = 0; attempt < COED_RESTARTS && best?.clashes !== 0; attempt++) {
    const seats = shuffled(genders, random);
    for (let improved = true; improved; ) {
      improved = false;
      for (let i = 0; i < n; i++) {
        for (let j = i + 1; j < n; j++) {
          if (seats[i] === seats[j]) continue;
          const before = around(seats, i, j);
          [seats[i], seats[j]] = [seats[j], seats[i]];
          if (around(seats, i, j) < before) improved = true;
          else [seats[i], seats[j]] = [seats[j], seats[i]];
        }
      }
    }
    const clashes = games.reduce((sum, g) => sum + clash(seats, g), 0);
    if (!best || clashes < best.clashes) best = { seats, clashes };
  }
  return best;
}

/**
 * Re-cut the design's rounds into rounds of at most `courts` games, and make a
 * night of `length` of them.
 *
 * A design round holds m games; the courts take c at a time. Any lcm(m, c)/m
 * design rounds hold a whole number of court rounds' worth of games, so they
 * are cut as a block: a small exact search splits the block's games into
 * rounds of c games where nobody plays twice. A leftover design round at the
 * end is cut on its own, which leaves at most one short round. No game appears
 * twice, which is all the partner and opponent limits depend on; restarts and
 * `arrange` only share games and spread rests better.
 */
function packRounds(
  design: PlannedRound[],
  playerCount: number,
  courts: number,
  length: number,
  random: () => number,
  restarts = 20,
): PlannedRound[] | null {
  const m = design[0].length;
  const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));
  const block = courts / gcd(m, courts); // design rounds per block
  const target = Math.ceil((design.length * m) / courts);

  let best: PlannedRound[] | null = null;
  let bestScore = Infinity;

  for (let attempt = 0; attempt < restarts; attempt++) {
    let remaining = shuffled(design, random);
    const out: PlannedRound[] = [];
    let ok = true;
    // A shorter night needs its own rounds and a few spare to choose from.
    while (remaining.length > 0 && out.length < length + m && ok) {
      // Not every choice of design rounds splits cleanly, so try a few
      // different companions for the first one before giving up.
      let cut: PlannedRound[] | null = null;
      let taken: PlannedRound[] = [];
      for (let tries = 0; tries < 40 && !cut; tries++) {
        const rest = shuffled(remaining.slice(1), random);
        taken = [remaining[0], ...rest.slice(0, block - 1)];
        cut = splitBlock(taken.flat(), courts, random);
      }
      if (!cut) ok = false;
      else {
        out.push(...cut);
        remaining = remaining.filter((r) => !taken.includes(r));
      }
    }
    if (!ok || (length === target && out.length !== target)) continue;
    // A short round only ever closes the full design.
    const full = out.filter((r) => r.length === courts);
    const night = arrange(full, Math.min(length, full.length), playerCount);
    if (night.length < length) night.push(...out.filter((r) => r.length < courts));
    const score = unevenness(night, playerCount);
    if (score < bestScore) {
      best = night;
      bestScore = score;
      if (score === 0) break;
    }
  }
  return best;
}

/**
 * Split a block of games into rounds of `courts` games with nobody twice in a
 * round; the last round may be short when the block is. Backtracking with a
 * step budget, since a block is at most a dozen or so games.
 */
function splitBlock(
  games: PlannedMatch[],
  courts: number,
  random: () => number,
): PlannedRound[] | null {
  const pool = shuffled(games, random);
  const used = new Array(pool.length).fill(false);
  const rounds: PlannedRound[] = [];
  let budget = 20_000;

  const fill = (round: PlannedMatch[], busy: Set<number>, from: number, left: number): boolean => {
    if (--budget < 0) return false;
    const want = Math.min(courts, left);
    if (round.length === want) {
      rounds.push([...round]);
      if (left - want === 0 || fill([], new Set(), 0, left - want)) return true;
      rounds.pop();
      return false;
    }
    // The first unused game always opens a new round, so the same split
    // isn't explored in every order.
    for (let k = round.length === 0 ? pool.findIndex((_, x) => !used[x]) : from; k < pool.length; k++) {
      if (used[k] || pool[k].some((p) => busy.has(p))) continue;
      used[k] = true;
      const next = new Set(busy);
      for (const p of pool[k]) next.add(p);
      round.push(pool[k]);
      if (fill(round, next, k + 1, left)) return true;
      round.pop();
      used[k] = false;
      if (round.length === 0) break;
    }
    return false;
  };

  return fill([], new Set(), 0, pool.length) ? rounds : null;
}

/** Choose `length` of these rounds and their order, swapping while that evens the night out. */
function arrange(rounds: PlannedRound[], length: number, playerCount: number): PlannedRound[] {
  const order = [...rounds];
  let score = unevenness(order.slice(0, length), playerCount);
  for (let better = true; better && score > 0; ) {
    better = false;
    for (let i = 0; i < length; i++) {
      for (let j = i + 1; j < order.length; j++) {
        [order[i], order[j]] = [order[j], order[i]];
        const swapped = unevenness(order.slice(0, length), playerCount);
        if (swapped < score) {
          score = swapped;
          better = true;
        } else {
          [order[i], order[j]] = [order[j], order[i]];
        }
      }
    }
  }
  return order.slice(0, length);
}

/** Zero when games are shared as evenly as they can be and nobody rests twice running. */
function unevenness(rounds: PlannedRound[], playerCount: number): number {
  const games = new Array<number>(playerCount).fill(0);
  let slots = 0;
  for (const round of rounds) for (const g of round) for (const p of g) { games[p]++; slots++; }
  const square = (x: number) => x * x;
  const uneven = games.reduce((sum, x) => sum + square(x), 0) - evenly(slots, playerCount, square);
  return 1_000 * uneven + backToBackRests(rounds, playerCount);
}

/** How often someone sits two rounds in a row. */
function backToBackRests(rounds: PlannedRound[], playerCount: number): number {
  let count = 0;
  let prev = new Set<number>();
  for (const round of rounds) {
    const playing = new Set(round.flat());
    const sitting = new Set<number>();
    for (let p = 0; p < playerCount; p++) if (!playing.has(p)) sitting.add(p);
    for (const p of sitting) if (prev.has(p)) count++;
    prev = sitting;
  }
  return count;
}

/** What has already happened tonight, by player index. */
export interface PlayedSoFar {
  games: (player: number) => number;
  partnered: (a: number, b: number) => number;
  faced: (a: number, b: number) => number;
}

export interface OpponentPlanOptions {
  random?: () => number;
  /**
   * Gender per player. A draw from the design hands its seats out by coedSeats,
   * so two men face two women as rarely as that design allows. It never costs
   * either limit, and a searched draw ignores it.
   */
  genders?: readonly Gender[];
  /** For rounds added to a night already under way: its games count too. */
  played?: PlayedSoFar;
  /** Annealing steps per restart for the fallback search. */
  steps?: number;
  restarts?: number;
}

export interface OpponentPlan {
  rounds: PlannedRound[];
  /** True when every pair partners exactly once and opposes exactly twice. */
  exact: boolean;
}

/**
 * How far short of the design a night is still cut from it. Hardly anyone goes
 * without a meeting that way (about one pair), and the rounds left out are there
 * for the organizer who adds one after all. Any shorter, and a search shares the
 * meetings out much better.
 */
const NEARLY_WHOLE = 2;

/**
 * Plan a partner once, face twice night.
 *
 * At the design's full length on these courts, or nearly, the design: exact
 * where a whist tournament exists. Otherwise the most even schedule the search
 * finds, unless that breaks a limit the design would have kept. Null only for an
 * impossible shape: fewer than four players, no courts, or no rounds.
 */
export function planOpponentBalanced(
  playerCount: number,
  courtCount: number,
  rounds: number,
  options: OpponentPlanOptions = {},
): OpponentPlan | null {
  const random = options.random ?? Math.random;
  const courts = courtsUsed(playerCount, courtCount);
  if (courts === 0 || rounds < 1) return null;

  if (options.played) return { rounds: anneal(playerCount, courts, rounds, options), exact: false };

  const design = designRounds(playerCount);
  const longest = designLength(playerCount, courtCount) ?? 0;
  const cut = () => cutFromDesign(design!, playerCount, courts, rounds, options.genders, random);
  if (rounds <= longest && rounds >= longest - NEARLY_WHOLE) {
    const night = cut();
    if (night) return { rounds: night, exact: rounds === longest && whistPossible(playerCount) };
  }

  const searched = anneal(playerCount, courts, rounds, options);
  const missed = rounds < longest && !keepsLimits(searched, playerCount);
  return { rounds: (missed ? cut() : null) ?? searched, exact: false };
}

/** Nobody partners anyone twice, and nobody faces anyone more than twice. */
export function keepsLimits(schedule: PlannedRound[], playerCount: number): boolean {
  const { partner, opponent } = pairCounts(schedule, playerCount);
  return partner.every((c) => c <= 1) && opponent.every((c) => c <= 2);
}

/**
 * A night of `length` rounds out of the design. Leaving games out only ever
 * lowers a count, so any part of it keeps both limits.
 *
 * Seats and round order are random, so two nights with the same count don't
 * produce the same draw. On a mixed night the seats stay random within each
 * gender: coedSeats says which are whose.
 */
function cutFromDesign(
  design: PlannedRound[],
  playerCount: number,
  courts: number,
  length: number,
  genders: readonly Gender[] | undefined,
  random: () => number,
): PlannedRound[] | null {
  const order = shuffled([...Array(playerCount).keys()], random);
  const coed = genders ? coedSeats(genders) : null;
  const label = coed
    ? coed.seats.map((gender) => {
        const next = order.findIndex((p) => genders![p] === gender);
        return order.splice(next, 1)[0];
      })
    : order;
  const relabelled = shuffled(design, random).map((round) =>
    round.map((g) => g.map((p) => label[p]) as PlannedMatch),
  );
  return packRounds(relabelled, playerCount, courts, length, random);
}

// ---------------------------------------------------------------------------
// Fallback: simulated annealing over whole schedules
// ---------------------------------------------------------------------------

/*
 * Priorities, strictly ordered by weight: even games per player, then
 * partnerships as even as possible (so nobody partners twice while a pair
 * hasn't partnered at all), then opponent counts as even as possible, then
 * avoiding back-to-back rests. Each term is a sum of squares, which for a
 * fixed total is smallest when the counts are as equal as they can be.
 * W_THIRD comes on top for every meeting past the second, which is the
 * format's limit and not just an uneven count.
 */
const W_GAMES = 1e7;
const W_PARTNER = 1e4;
const W_OPPONENT = 10;
const W_THIRD = 40;
const W_REST = 1;
/** Temperatures in cost units: a few opponent imbalances early, none late. */
const T_START = 40;
const T_END = 0.5;

function anneal(
  n: number,
  courts: number,
  roundCount: number,
  options: OpponentPlanOptions,
): PlannedRound[] {
  const random = options.random ?? Math.random;
  const { played } = options;
  const seats = courts * 4;
  // On top of a night under way, many short tries find a way through more often
  // than a few long ones. Each is as long as what's left to draw, and together
  // they take about as long as a new night does.
  const steps = options.steps ?? (played ? 60 * seats * roundCount : 200_000);
  const restarts =
    options.restarts ?? (played ? Math.ceil(8_000 / (seats * Math.max(4, roundCount))) : 3);

  let best: PlannedRound[] = [];
  let bestCost = Infinity;
  // With games already played there is no telling how even it can still get.
  const floor = played ? -Infinity : lowerBound(n, seats, roundCount);

  for (let attempt = 0; attempt < restarts && bestCost > floor; attempt++) {
    // Each round is an order of all players; the first `seats` are on court in
    // fours (a1 a2 b1 b2), the rest sit. Start from an even rest rotation.
    const order: number[][] = [];
    const base = shuffled([...Array(n).keys()], random);
    for (let r = 0; r < roundCount; r++) {
      const off = (r * seats) % n;
      const rotated = base.slice(off).concat(base.slice(0, off));
      order.push(shuffled(rotated.slice(0, seats), random).concat(rotated.slice(seats)));
    }

    const games = Array.from({ length: n }, (_, p) => played?.games(p) ?? 0);
    const partner = new Int32Array(n * n);
    const opp = new Int32Array(n * n);
    if (played) {
      for (let a = 0; a < n; a++) {
        for (let b = a + 1; b < n; b++) {
          partner[a * n + b] = played.partnered(a, b);
          opp[a * n + b] = played.faced(a, b);
        }
      }
    }
    const sits: boolean[][] = order.map(() => new Array(n).fill(false));
    // Counted from where the night stands, so only differences mean anything.
    let cost = 0;

    const bump = (arr: Int32Array, a: number, b: number, d: number, w: number, third = 0) => {
      const i = a < b ? a * n + b : b * n + a;
      const x = arr[i];
      cost += w * ((x + d) * (x + d) - x * x) + third * (pastTwo(x + d) - pastTwo(x));
      arr[i] = x + d;
    };
    const restCost = (r: number, p: number) =>
      (r > 0 && sits[r - 1][p] ? 1 : 0) + (r + 1 < roundCount && sits[r + 1][p] ? 1 : 0);

    const applyRound = (r: number, d: 1 | -1) => {
      const o = order[r];
      for (let k = 0; k < seats; k += 4) {
        const [a1, a2, b1, b2] = [o[k], o[k + 1], o[k + 2], o[k + 3]];
        bump(partner, a1, a2, d, W_PARTNER);
        bump(partner, b1, b2, d, W_PARTNER);
        bump(opp, a1, b1, d, W_OPPONENT, W_THIRD);
        bump(opp, a1, b2, d, W_OPPONENT, W_THIRD);
        bump(opp, a2, b1, d, W_OPPONENT, W_THIRD);
        bump(opp, a2, b2, d, W_OPPONENT, W_THIRD);
        for (const p of [a1, a2, b1, b2]) {
          const g = games[p];
          cost += W_GAMES * ((g + d) * (g + d) - g * g);
          games[p] = g + d;
        }
      }
      for (let k = seats; k < n; k++) {
        const p = o[k];
        if (d < 0) {
          cost -= W_REST * restCost(r, p);
          sits[r][p] = false;
        } else {
          sits[r][p] = true;
          cost += W_REST * restCost(r, p);
        }
      }
    };

    for (let r = 0; r < roundCount; r++) applyRound(r, 1);

    let localBest = cost;
    let localOrder = order.map((o) => [...o]);
    let temp = T_START;
    const cooling = Math.pow(T_END / T_START, 1 / steps);

    const teams = courts * 2;
    // A move is a list of seat swaps, each in a given round.
    const move: Array<[number, number, number]> = [];
    const rounds = new Set<number>();
    const doMove = () => {
      for (const [r, i, j] of move) [order[r][i], order[r][j]] = [order[r][j], order[r][i]];
    };
    const remove = () => { for (const r of rounds) applyRound(r, -1); };
    const add = () => { for (const r of rounds) applyRound(r, 1); };

    for (let s = 0; s < steps && localBest > floor; s++, temp *= cooling) {
      const r = Math.floor(random() * roundCount);
      move.length = 0;
      rounds.clear();
      rounds.add(r);
      const kind = random();
      if (teams >= 4 && kind < 0.4) {
        // Swap two whole teams between games: partnerships stay as they are,
        // only who faces whom changes. Late in the search, when partnerships
        // are settled, this is the move that evens out the opponents.
        const t1 = Math.floor(random() * teams);
        let t2 = Math.floor(random() * (teams - 1));
        if (t2 >= t1) t2++;
        if (Math.floor(t1 / 2) === Math.floor(t2 / 2)) continue; // same game
        move.push([r, 2 * t1, 2 * t2], [r, 2 * t1 + 1, 2 * t2 + 1]);
      } else if (n > seats && kind < 0.7) {
        // Trade a game and a rest between two players across two rounds, so
        // everyone's game count stays put while the company changes.
        const i = Math.floor(random() * seats);
        const j = seats + Math.floor(random() * (n - seats));
        const x = order[r][i];
        const y = order[r][j];
        const options: number[] = [];
        for (let q = 0; q < roundCount; q++) {
          if (q !== r && sits[q][x] && !sits[q][y]) options.push(q);
        }
        if (options.length === 0) continue;
        const q = options[Math.floor(random() * options.length)];
        const xi = order[q].indexOf(x);
        const yi = order[q].indexOf(y);
        move.push([r, i, j], [q, xi, yi]);
        rounds.add(q);
      } else {
        const i = Math.floor(random() * seats);
        let j = Math.floor(random() * (n - 1));
        if (j >= i) j++;
        // Swapping two seats in the same team changes nothing.
        if (j < seats && Math.floor(i / 2) === Math.floor(j / 2)) continue;
        move.push([r, i, j]);
      }

      const before = cost;
      remove();
      doMove();
      add();
      const delta = cost - before;
      if (delta <= 0 || random() < Math.exp(-delta / temp)) {
        if (cost < localBest) {
          localBest = cost;
          localOrder = order.map((o) => [...o]);
        }
      } else {
        remove();
        doMove();
        add();
      }
    }

    if (localBest < bestCost) {
      bestCost = localBest;
      best = localOrder.map((o) => {
        const round: PlannedRound = [];
        for (let k = 0; k < seats; k += 4) round.push([o[k], o[k + 1], o[k + 2], o[k + 3]]);
        return round;
      });
    }
  }

  return best;
}

const pastTwo = (meetings: number) => Math.max(0, meetings - 2);

/** `cost` summed over `total` units spread as evenly as possible over `bins`. */
export function evenly(total: number, bins: number, cost: (count: number) => number): number {
  const lo = Math.floor(total / bins);
  const hi = total - lo * bins; // bins that get one more
  return hi * cost(lo + 1) + (bins - hi) * cost(lo);
}

/** The cost of a perfectly even schedule; the search stops if it gets there. */
function lowerBound(n: number, seats: number, rounds: number): number {
  const pairs = (n * (n - 1)) / 2;
  const games = rounds * (seats / 4);
  const square = (x: number) => x * x;
  return (
    W_GAMES * evenly(rounds * seats, n, square) +
    W_PARTNER * evenly(games * 2, pairs, square) +
    W_OPPONENT * evenly(games * 4, pairs, square) +
    W_THIRD * evenly(games * 4, pairs, pastTwo)
  );
}

/** Partner and opponent counts per pair, for tests and the UI. */
export function pairCounts(
  schedule: PlannedRound[],
  playerCount: number,
): { partner: number[]; opponent: number[] } {
  const idx = (a: number, b: number) => {
    const [x, y] = a < b ? [a, b] : [b, a];
    return x * playerCount - (x * (x + 1)) / 2 + (y - x - 1);
  };
  const pairs = (playerCount * (playerCount - 1)) / 2;
  const partner = new Array(pairs).fill(0);
  const opponent = new Array(pairs).fill(0);
  for (const round of schedule) {
    for (const [a1, a2, b1, b2] of round) {
      partner[idx(a1, a2)]++;
      partner[idx(b1, b2)]++;
      for (const a of [a1, a2]) for (const b of [b1, b2]) opponent[idx(a, b)]++;
    }
  }
  return { partner, opponent };
}

/**
 * The format as the app draws it: `rounds` more rounds for these players, on
 * top of whatever has been played tonight. The counterpart of planRegular.
 *
 * On a night under way it searches around the games already played, which keeps
 * both limits as far as it can: when the group has grown or shrunk, some pairs
 * may meet a third time. When it hasn't, the `unplayed` rounds being replaced
 * already hold a better answer, so they are kept with any newcomer in the seat
 * of whoever left.
 */
export function planOpponent(
  players: GenPlayer[],
  courtCount: number,
  rounds: number,
  history: SessionHistory = emptyHistory(),
  random: () => number = Math.random,
  unplayed: Games[] = [],
): Round[] {
  const started = Object.keys(history.gamesPlayed).length > 0;
  const kept =
    started && unplayed.length === rounds
      ? reseat(unplayed, players, courtsUsed(players.length, courtCount), history, random)
      : null;
  if (kept) return kept;

  const id = (i: number) => players[i].id;
  const plan = planOpponentBalanced(players.length, courtCount, rounds, {
    random,
    genders: players.map((p) => p.gender ?? "unspecified"),
    played: started
      ? {
          games: (i) => history.gamesPlayed[id(i)] ?? 0,
          partnered: (a, b) => history.partnerCounts[pairKey(id(a), id(b))] ?? 0,
          faced: (a, b) => history.opponentCounts[pairKey(id(a), id(b))] ?? 0,
        }
      : undefined,
  });

  return (plan?.rounds ?? []).map((round) =>
    asRound(round.map(([a1, a2, b1, b2]) => [id(a1), id(a2), id(b1), id(b2)]), players),
  );
}

function asRound(games: Games, players: GenPlayer[]): Round {
  const playing = new Set(games.flat());
  return {
    courts: games.map(([a1, a2, b1, b2], i) => ({ courtNo: i + 1, teamA: [a1, a2], teamB: [b1, b2] })),
    sittingOut: players.filter((p) => !playing.has(p.id)).map((p) => p.id),
  };
}

/**
 * The unplayed rounds in a new order, with each newcomer in the seat of somebody
 * who left. Null when the group isn't the same size, the courts have changed, or
 * a limit wouldn't hold after all.
 */
function reseat(
  unplayed: Games[],
  players: GenPlayer[],
  courts: number,
  history: SessionHistory,
  random: () => number,
): Round[] | null {
  const seated = new Set(unplayed.flat(2));
  const here = new Set(players.map((p) => p.id));
  const left = [...seated].filter((id) => !here.has(id));
  // Someone who has played tonight but isn't in these rounds is only resting.
  const arrived = shuffled(
    players.map((p) => p.id).filter((id) => !seated.has(id) && !history.gamesPlayed[id]),
    random,
  );
  if (left.length !== arrived.length || unplayed.some((games) => games.length > courts)) return null;

  const seatOf = new Map(left.map((id, i) => [id, arrived[i]]));
  const now = (id: string) => seatOf.get(id) ?? id;
  const full = unplayed.filter((games) => games.length === courts);
  const short = unplayed.filter((games) => games.length < courts);
  // The design may close with one short round. Otherwise a court has been added.
  if (short.length > 1 || full.length === 0) return null;

  const night = [...shuffled(full, random), ...short].map((games) =>
    asRound(
      shuffled(games, random).map(([a1, a2, b1, b2]) => [now(a1), now(a2), now(b1), now(b2)]),
      players,
    ),
  );
  const after = night.reduce(applyRound, history);
  const kept = players.every((a, i) =>
    players.slice(i + 1).every((b) => {
      const pair = pairKey(a.id, b.id);
      return (after.partnerCounts[pair] ?? 0) <= 1 && (after.opponentCounts[pair] ?? 0) <= 2;
    }),
  );
  return kept ? night : null;
}
