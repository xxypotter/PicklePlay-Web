/**
 * Opponent balanced round robin.
 *
 * The goal: every pair of players partners exactly once and faces each other
 * exactly twice. That design is a *whist tournament*. Counting shows when it
 * can exist: n players have C(n,2) pairs, every game spends two partnerships,
 * so C(n,2) must be even, which is n ≡ 0 or 1 (mod 4). Each game also creates
 * four opponent meetings, 4 · C(n,2)/2 = 2 · C(n,2), so "twice each" is exactly
 * what the game count allows. For every such n from 4 to 24 a design exists,
 * and the small tables below build one.
 *
 * When the design can't be had (6, 7, 10, 11 players, a round count other
 * than the full length, or a full length past the session cap) the planner
 * still searches for the most even schedule: games split evenly first, then no
 * partner twice where the arithmetic allows it, then opponent counts as close
 * to each other as possible.
 *
 * Pure, seeded and index-based, like ./schedule.ts.
 */
import { matchViolates, type Gender } from "./gender";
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
 * women: with eight of each, anywhere from 6 to 11 of the 60. This finds a
 * seating with the fewest, by swapping a man and a woman for as long as it helps, from
 * many starting points.
 *
 * Deterministic on purpose. The play screen quotes the count before the
 * organizer taps, and the draw that follows has to match it.
 */
export function coedSeats(genders: readonly Gender[]): { seats: Gender[]; clashes: number } | null {
  const n = genders.length;
  const games = whistRounds(n)?.flat();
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
 * Re-cut the design's rounds into rounds of at most `courts` games.
 *
 * A design round holds m games; the courts take c at a time. Any lcm(m, c)/m
 * design rounds hold a whole number of court rounds' worth of games, so they
 * are cut as a block: a small exact search splits the block's games into
 * rounds of c games where nobody plays twice. A leftover design round at the
 * end is cut on its own, which leaves at most one short round. Every game
 * appears exactly once, which is all the partner and opponent counts depend
 * on; restarts only shuffle the blocks to spread rests better.
 */
function packRounds(
  design: PlannedRound[],
  playerCount: number,
  courts: number,
  random: () => number,
  restarts = 60,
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
    while (remaining.length > 0 && ok) {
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
    if (!ok || out.length !== target) continue;
    const score = backToBackRests(out, playerCount);
    if (score < bestScore) {
      best = out;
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

export interface OpponentPlanOptions {
  random?: () => number;
  /**
   * Gender per player, for a mixed night whose organizer chose the exact
   * design. Seats are then handed out by coedSeats, so two men face two women
   * as rarely as the design allows. Ignored when the design doesn't apply.
   */
  genders?: readonly Gender[];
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
 * Plan an opponent balanced round robin.
 *
 * Exact whenever the player count allows a design and the round count is the
 * design's full length on these courts. Otherwise the most even schedule the
 * search finds for the round count asked. Null only for an impossible shape:
 * fewer than four players, no courts, or no rounds.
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

  if (whistRoundCount(playerCount, courtCount) === rounds) {
    const design = whistRounds(playerCount)!;
    // Random seat labels and round order, so two nights with the same count
    // don't produce the same draw. On a mixed night the labels stay random
    // within each gender: coedSeats says which seats are whose.
    const order = shuffled([...Array(playerCount).keys()], random);
    const coed = options.genders ? coedSeats(options.genders) : null;
    const label = coed
      ? coed.seats.map((gender) => {
          const next = order.findIndex((p) => options.genders![p] === gender);
          return order.splice(next, 1)[0];
        })
      : order;
    const relabelled = shuffled(design, random).map((round) =>
      round.map((g) => g.map((p) => label[p]) as PlannedMatch),
    );
    const perRound = relabelled[0].length;
    const packed =
      courts >= perRound
        ? relabelled
        : packRounds(relabelled, playerCount, courts, random);
    if (packed) return { rounds: packed, exact: true };
  }

  return { rounds: anneal(playerCount, courts, rounds, options), exact: false };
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
 */
const W_GAMES = 1e7;
const W_PARTNER = 1e4;
const W_OPPONENT = 10;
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
  const steps = options.steps ?? 200_000;
  const restarts = options.restarts ?? 3;
  const seats = courts * 4;

  let best: PlannedRound[] = [];
  let bestCost = Infinity;
  const floor = lowerBound(n, seats, roundCount);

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

    const games = new Array(n).fill(0);
    const partner = new Int32Array(n * n);
    const opp = new Int32Array(n * n);
    const sits: boolean[][] = order.map(() => new Array(n).fill(false));
    let cost = 0;

    const bump = (arr: Int32Array, a: number, b: number, d: number, w: number) => {
      const i = a < b ? a * n + b : b * n + a;
      const x = arr[i];
      cost += w * ((x + d) * (x + d) - x * x);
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
        bump(opp, a1, b1, d, W_OPPONENT);
        bump(opp, a1, b2, d, W_OPPONENT);
        bump(opp, a2, b1, d, W_OPPONENT);
        bump(opp, a2, b2, d, W_OPPONENT);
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

/** Sum of squares of `total` units spread as evenly as possible over `bins`. */
function evenSquares(total: number, bins: number): number {
  const lo = Math.floor(total / bins);
  const hi = total - lo * bins; // bins that get one more
  return hi * (lo + 1) ** 2 + (bins - hi) * lo ** 2;
}

/** The cost of a perfectly even schedule; the search stops if it gets there. */
function lowerBound(n: number, seats: number, rounds: number): number {
  const pairs = (n * (n - 1)) / 2;
  const games = rounds * (seats / 4);
  return (
    W_GAMES * evenSquares(rounds * seats, n) +
    W_PARTNER * evenSquares(games * 2, pairs) +
    W_OPPONENT * evenSquares(games * 4, pairs)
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
