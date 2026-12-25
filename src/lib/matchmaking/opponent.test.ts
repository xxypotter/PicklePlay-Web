import { describe, expect, it } from "vitest";
import { countViolations, type Gender } from "./gender";
import {
  coedSeats,
  pairCounts,
  planOpponentBalanced,
  whistGameCount,
  whistPossible,
  whistRoundCount,
  whistRounds,
} from "./opponent";
import { exactOnMixed, planOpponentRounds } from "./plan";
import type { PlannedRound } from "./schedule";

/** Seeded generator so failures reproduce. */
function mulberry32(seed: number): () => number {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const WHIST = [4, 5, 8, 9, 12, 13, 16, 17, 20, 21, 24];

function gamesEach(schedule: PlannedRound[], n: number): number[] {
  const games = new Array(n).fill(0);
  for (const round of schedule) for (const g of round) for (const p of g) games[p]++;
  return games;
}

function expectValidRounds(schedule: PlannedRound[], n: number, courts: number) {
  for (const round of schedule) {
    expect(round.length).toBeLessThanOrEqual(courts);
    const seen = round.flat();
    expect(new Set(seen).size).toBe(seen.length); // nobody twice in a round
    for (const p of seen) expect(p >= 0 && p < n).toBe(true);
  }
}

describe("whist designs", () => {
  it("exist exactly for n ≡ 0 or 1 mod 4", () => {
    for (let n = 4; n <= 24; n++) expect(whistPossible(n)).toBe(WHIST.includes(n));
  });

  it.each(WHIST)("%i players: partner every pair once, oppose every pair twice", (n) => {
    const rounds = whistRounds(n)!;
    expect(rounds).not.toBeNull();
    expect(rounds.length).toBe(n % 4 === 0 ? n - 1 : n);
    expect(rounds.flat().length).toBe(whistGameCount(n));
    expectValidRounds(rounds, n, Math.floor(n / 4));
    const { partner, opponent } = pairCounts(rounds, n);
    expect(partner.every((c) => c === 1)).toBe(true);
    expect(opponent.every((c) => c === 2)).toBe(true);
  });
});

describe("planOpponentBalanced, exact", () => {
  // Every player count and court count where the full design fits the cap.
  const cases: Array<[number, number]> = [];
  for (const n of WHIST) {
    for (let c = 1; c <= 4; c++) {
      const r = whistRoundCount(n, c);
      if (r !== null && r <= 20) cases.push([n, c]);
    }
  }

  it.each(cases)("%i players on %i courts", (n, c) => {
    for (let seed = 1; seed <= 5; seed++) {
      const rounds = whistRoundCount(n, c)!;
      const plan = planOpponentBalanced(n, c, rounds, { random: mulberry32(seed) })!;
      expect(plan.exact).toBe(true);
      expect(plan.rounds.length).toBe(rounds);
      expectValidRounds(plan.rounds, n, c);
      // Every round but possibly the last uses every court it can.
      const full = Math.min(c, Math.floor(n / 4));
      for (const round of plan.rounds.slice(0, -1)) expect(round.length).toBe(full);
      const { partner, opponent } = pairCounts(plan.rounds, n);
      expect(partner.every((x) => x === 1)).toBe(true);
      expect(opponent.every((x) => x === 2)).toBe(true);
      expect(gamesEach(plan.rounds, n).every((g) => g === n - 1)).toBe(true);
    }
  });

  it("relabels players, so two draws differ", () => {
    const a = planOpponentBalanced(8, 2, 7, { random: mulberry32(1) })!;
    const b = planOpponentBalanced(8, 2, 7, { random: mulberry32(2) })!;
    expect(a.rounds).not.toEqual(b.rounds);
  });
});

describe("the exact design on a mixed night", () => {
  const roster = (men: number, women: number, other = 0): Gender[] => [
    ...Array<Gender>(men).fill("male"),
    ...Array<Gender>(women).fill("female"),
    ...Array<Gender>(other).fill("unspecified"),
  ];

  /** Fewest two-men-v-two-women games over every way to seat `men` men, by brute force. */
  function fewest(n: number, men: number): number {
    const games = whistRounds(n)!.flat().map(([a, b, c, d]) => [(1 << a) | (1 << b), (1 << c) | (1 << d)]);
    let best = Infinity;
    for (let seats = 0; seats < 1 << n; seats++) {
      let bits = 0;
      for (let v = seats; v; v &= v - 1) bits++;
      if (bits !== men) continue;
      let clashes = 0;
      for (const [x, y] of games) {
        if (((seats & x) === x && !(seats & y)) || ((seats & y) === y && !(seats & x))) clashes++;
      }
      best = Math.min(best, clashes);
    }
    return best;
  }

  it.each([4, 5, 8, 9, 12, 13])("%i players: seats every split with as few clashes as possible", (n) => {
    for (let men = 2; men <= n - 2; men++) {
      const { seats, clashes } = coedSeats(roster(men, n - men))!;
      expect(clashes).toBe(fewest(n, men));
      expect(countViolations(whistRounds(n)!, seats)).toBe(clashes);
      expect(seats.filter((g) => g === "male")).toHaveLength(men);
    }
  });

  it.each([
    [4, 4, 0, 2],
    [6, 2, 0, 2],
    [3, 3, 2, 2],
    [5, 4, 0, 2],
    [6, 6, 0, 3],
    [8, 8, 0, 4],
  ])("%i men, %i women, %i unstated on %i courts: draws exactly what was quoted, whoever sits where", (m, f, u, courts) => {
    const n = m + f + u;
    for (let seed = 1; seed <= 5; seed++) {
      // Shuffled, so the seating can't rely on men being listed first.
      const random = mulberry32(seed);
      const genders = roster(m, f, u).map((g) => [random(), g] as const).sort((a, b) => a[0] - b[0]).map(([, g]) => g);
      const quote = exactOnMixed(genders, courts)!;
      const plan = planOpponentBalanced(n, courts, quote.rounds, { random, genders })!;
      expect(plan.exact).toBe(true);
      expect(plan.rounds).toHaveLength(quote.rounds);
      expect(plan.rounds.flat()).toHaveLength(quote.games);
      expect(countViolations(plan.rounds, genders)).toBe(quote.clashes);
      const { partner, opponent } = pairCounts(plan.rounds, n);
      expect(partner.every((x) => x === 1)).toBe(true);
      expect(opponent.every((x) => x === 2)).toBe(true);
    }
  });

  it("is only offered where the exact design exists", () => {
    expect(exactOnMixed(roster(4, 4), 2)).toEqual({ rounds: 7, games: 14, clashes: 2 });
    expect(exactOnMixed(roster(5, 5), 2)).toBeNull();
    // 17 players need more than 20 rounds on 3 courts.
    expect(exactOnMixed(roster(9, 8), 3)).toBeNull();
  });
});

describe("planOpponentBalanced, balanced fallback", () => {
  const spread = (xs: number[]) => Math.max(...xs) - Math.min(...xs);

  it.each([
    [6, 1, 9],
    [7, 1, 14],
    [10, 2, 10],
    [11, 2, 11],
    [14, 3, 14],
  ])("%i players on %i courts over %i rounds", (n, c, r) => {
    const plan = planOpponentBalanced(n, c, r, { random: mulberry32(7) })!;
    expect(plan.exact).toBe(false);
    expect(plan.rounds.length).toBe(r);
    expectValidRounds(plan.rounds, n, c);
    for (const round of plan.rounds) expect(round.length).toBe(Math.min(c, Math.floor(n / 4)));

    // Games split evenly (these lengths divide evenly).
    expect(spread(gamesEach(plan.rounds, n))).toBe(0);

    const { partner, opponent } = pairCounts(plan.rounds, n);
    // Partnerships as even as the count allows: never two apart.
    expect(spread(partner)).toBeLessThanOrEqual(1);
    // Opponents within two of each other; the exact design would be zero.
    expect(spread(opponent)).toBeLessThanOrEqual(2);
  });

  it("11 players on 2 courts: nobody partners twice, everyone faces everyone", () => {
    const plan = planOpponentBalanced(11, 2, 11, { random: mulberry32(3) })!;
    const { partner, opponent } = pairCounts(plan.rounds, 11);
    expect(Math.max(...partner)).toBe(1);
    expect(Math.min(...opponent)).toBeGreaterThanOrEqual(1);
    expect(Math.max(...opponent)).toBeLessThanOrEqual(2);
  });

  it("a shorter night than the full design still balances", () => {
    const plan = planOpponentBalanced(8, 2, 4, { random: mulberry32(4) })!;
    expect(plan.exact).toBe(false);
    const { partner, opponent } = pairCounts(plan.rounds, 8);
    expect(Math.max(...partner)).toBe(1);
    expect(Math.max(...opponent)).toBeLessThanOrEqual(2);
  });

  it("refuses impossible shapes", () => {
    expect(planOpponentBalanced(3, 1, 3)).toBeNull();
    expect(planOpponentBalanced(8, 0, 3)).toBeNull();
    expect(planOpponentBalanced(8, 2, 0)).toBeNull();
  });
});

describe("planOpponentRounds", () => {
  it("suggests the full design where it fits", () => {
    expect(planOpponentRounds(8, 2)).toMatchObject({ rounds: 7, gamesEach: 7, exact: true });
    expect(planOpponentRounds(9, 2)).toMatchObject({ rounds: 9, gamesEach: 8, exact: true });
    expect(planOpponentRounds(12, 2)).toMatchObject({ rounds: 17, gamesEach: 11, exact: true });
    expect(planOpponentRounds(16, 3)).toMatchObject({ rounds: 20, gamesEach: 15, exact: true });
  });

  it("falls back to the regular round robin's length", () => {
    expect(planOpponentRounds(10, 2)?.exact).toBe(false);
    // 17 players on 3 courts would need 23 rounds, past the cap.
    expect(planOpponentRounds(17, 3)?.exact).toBe(false);
  });
});
