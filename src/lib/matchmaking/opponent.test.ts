import { describe, expect, it } from "vitest";
import { countViolations, type Gender } from "./gender";
import {
  applyRound,
  emptyHistory,
  pairKey,
  type Games,
  type GenPlayer,
  type Round,
  type SessionHistory,
} from "./generator";
import {
  coedSeats,
  designLength,
  designRounds,
  keepsLimits,
  pairCounts,
  planOpponent,
  planOpponentBalanced,
  whistGameCount,
  whistPossible,
  whistRoundCount,
  whistRounds,
} from "./opponent";
import { planOpponentRounds, splitsEvenly } from "./plan";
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

describe("the player counts in between", () => {
  const between = Array.from({ length: 21 }, (_, i) => i + 4).filter((n) => !WHIST.includes(n));

  it.each(between)("%i players: no partner twice, everyone met, nobody more than twice", (n) => {
    const rounds = designRounds(n)!;
    expect(rounds).toHaveLength(n);
    for (const round of rounds) expect(round).toHaveLength(Math.floor(n / 4));
    expectValidRounds(rounds, n, Math.floor(n / 4));
    const { partner, opponent } = pairCounts(rounds, n);
    expect(Math.max(...partner)).toBe(1);
    expect(Math.min(...opponent)).toBe(1);
    expect(Math.max(...opponent)).toBe(2);
    expect(new Set(gamesEach(rounds, n)).size).toBe(1);
  });
});

describe("never more than twice, at every length that allows it", () => {
  // Every court count for the sizes that turn up, full courts for the rest.
  it.each(Array.from({ length: 21 }, (_, i) => i + 4))("%i players", (n) => {
    const most = Math.floor(n / 4);
    for (let courts = n <= 12 ? 1 : most; courts <= most; courts++) {
      const longest = Math.min(20, designLength(n, courts)!);
      for (let rounds = 1; rounds <= longest; rounds++) {
        // A search this short seldom gets there by itself, which is the point:
        // what it can't find has to come from the design.
        const plan = planOpponentBalanced(n, courts, rounds, { random: mulberry32(rounds), steps: 400, restarts: 1 })!;
        expect(plan.rounds).toHaveLength(rounds);
        expectValidRounds(plan.rounds, n, courts);
        expect(keepsLimits(plan.rounds, n), `${courts} courts, ${rounds} rounds`).toBe(true);
      }
    }
  });

  // Just short of the full night, where the search used to let a third meeting in.
  it.each([
    [9, 2, 8],
    [12, 3, 10],
    [13, 3, 12],
    [15, 3, 14],
    [16, 4, 13],
  ])("%i players on %i courts for %i rounds: games stay even too", (n, courts, rounds) => {
    const plan = planOpponentBalanced(n, courts, rounds, { random: mulberry32(1) })!;
    expect(keepsLimits(plan.rounds, n)).toBe(true);
    const games = gamesEach(plan.rounds, n);
    expect(Math.max(...games) - Math.min(...games)).toBeLessThanOrEqual(1);
  }, 30_000);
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
  ])("%i men, %i women, %i unstated on %i courts: still exact, with the fewest such games, whoever sits where", (m, f, u, courts) => {
    const n = m + f + u;
    for (let seed = 1; seed <= 5; seed++) {
      // Shuffled, so the seating can't rely on men being listed first.
      const random = mulberry32(seed);
      const genders = roster(m, f, u).map((g) => [random(), g] as const).sort((a, b) => a[0] - b[0]).map(([, g]) => g);
      const { rounds } = planOpponentRounds(n, courts)!;
      const plan = planOpponentBalanced(n, courts, rounds, { random, genders })!;
      expect(plan.exact).toBe(true);
      expect(plan.rounds).toHaveLength(rounds);
      expect(countViolations(plan.rounds, genders)).toBe(coedSeats(genders)!.clashes);
      const { partner, opponent } = pairCounts(plan.rounds, n);
      expect(partner.every((x) => x === 1)).toBe(true);
      expect(opponent.every((x) => x === 2)).toBe(true);
    }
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

  it("otherwise suggests an even night that keeps both limits", () => {
    expect(planOpponentRounds(10, 2)).toMatchObject({ rounds: 10, gamesEach: 8, exact: false });
    // The regular round robin's 9, 14 and 20 would each bring a third meeting.
    expect(planOpponentRounds(6, 1)).toMatchObject({ rounds: 6, gamesEach: 4, exact: false });
    expect(planOpponentRounds(7, 1)).toMatchObject({ rounds: 7, gamesEach: 4, exact: false });
    expect(planOpponentRounds(15, 3)).toMatchObject({ rounds: 15, gamesEach: 12, exact: false });
    // 17 players on 3 courts would need 23 rounds, past the cap.
    expect(planOpponentRounds(17, 3)?.exact).toBe(false);

    for (let n = 4; n <= 24; n++) {
      for (let courts = 1; courts <= Math.floor(n / 4); courts++) {
        const plan = planOpponentRounds(n, courts);
        if (!plan) continue; // no even split under 20 rounds, e.g. 23 players on one court
        expect(plan.rounds).toBeGreaterThan(0);
        expect(plan.rounds).toBeLessThanOrEqual(Math.min(20, designLength(n, courts)!));
        expect(plan.exact || splitsEvenly(n, courts, plan.rounds)).toBe(true);
      }
    }
  });
});

describe("planOpponent, on top of a night already under way", () => {
  const squad = (n: number): GenPlayer[] => Array.from({ length: n }, (_, i) => ({ id: `p${i}`, rating: 3 }));
  const play = (rounds: Round[], history: SessionHistory = emptyHistory()) => rounds.reduce(applyRound, history);
  const most = (counts: Record<string, number>, players: GenPlayer[]) =>
    Math.max(...players.flatMap((a, i) => players.slice(i + 1).map((b) => counts[pairKey(a.id, b.id)] ?? 0)));

  it.each([
    ["a rebuild", 8, 3, 4],
    ["a rebuild with byes", 9, 4, 5],
    ["one more round", 9, 4, 1],
    ["one more round, ten players", 10, 6, 1],
  ])("%s keeps both limits (%i players, %i played, %i to come)", (_, n, played, left) => {
    for (let seed = 1; seed <= 3; seed++) {
      const random = mulberry32(seed);
      const { rounds } = planOpponentRounds(n, 2)!;
      const history = play(planOpponent(squad(n), 2, rounds, undefined, random).slice(0, played));
      const rest = planOpponent(squad(n), 2, left, history, random);
      expect(rest).toHaveLength(left);
      const all = play(rest, history);
      expect(most(all.partnerCounts, squad(n))).toBe(1);
      expect(most(all.opponentCounts, squad(n))).toBeLessThanOrEqual(2);
    }
  });

  const asGames = (rounds: Round[]) => rounds.map((r): Games => r.courts.map((c) => [...c.teamA, ...c.teamB]));

  // A new search can't keep both limits here. The rounds already drawn do.
  it.each([[8, 2, 1], [9, 2, 2], [12, 3, 3], [13, 3, 4], [16, 4, 5]])(
    "%i players on %i courts, %i rounds in: one out, one in, and both limits hold",
    (n, courts, played) => {
      for (let seed = 1; seed <= 5; seed++) {
        const random = mulberry32(seed);
        const night = planOpponent(squad(n), courts, planOpponentRounds(n, courts)!.rounds, undefined, random);
        const unplayed = asGames(night.slice(played));
        const now = [...squad(n).slice(1), { id: "new", rating: 3 }];
        const history = play(night.slice(0, played));
        const rest = planOpponent(now, courts, unplayed.length, history, random, unplayed);

        expect(rest).toHaveLength(unplayed.length);
        for (const round of rest) {
          const seated = round.courts.flatMap((c) => [...c.teamA, ...c.teamB]);
          expect([...seated, ...round.sittingOut].sort()).toEqual(now.map((p) => p.id).sort());
        }
        const all = play(rest, history);
        expect(most(all.partnerCounts, now)).toBe(1);
        expect(most(all.opponentCounts, now)).toBeLessThanOrEqual(2);
      }
    },
  );

  it("keeps the rounds it has when nobody has changed, but not in the same order", () => {
    const random = mulberry32(8);
    const night = planOpponent(squad(12), 3, 11, undefined, random);
    const unplayed = asGames(night.slice(2));
    const games = (rounds: Games[]) => rounds.map((r) => r.map((g) => g.join()).sort().join(" "));
    const rest = games(asGames(planOpponent(squad(12), 3, 9, play(night.slice(0, 2)), random, unplayed)));
    expect(rest).not.toEqual(games(unplayed));
    expect([...rest].sort()).toEqual(games(unplayed).sort());
  });

  it("draws afresh when a court has been added", () => {
    const random = mulberry32(6);
    const night = planOpponent(squad(12), 2, 6, undefined, random);
    const rest = planOpponent(squad(12), 3, 4, play(night.slice(0, 2)), random, asGames(night.slice(2)));
    for (const round of rest) expect(round.courts).toHaveLength(3);
  });

  it.each([[8, 2], [9, 2], [10, 2], [12, 3], [16, 4]])(
    "%i players on %i courts: a night drawn two rounds short can still be finished",
    (n, courts) => {
      const random = mulberry32(n);
      let history = play(planOpponent(squad(n), courts, designLength(n, courts)! - 2, undefined, random));
      for (let added = 0; added < 2; added++) {
        history = play(planOpponent(squad(n), courts, 1, history, random), history);
        expect(most(history.partnerCounts, squad(n))).toBe(1);
        expect(most(history.opponentCounts, squad(n))).toBeLessThanOrEqual(2);
      }
    },
  );

  it("a late arrival is drawn in without repeating a partner, and the odd third meeting at most", () => {
    for (let seed = 1; seed <= 3; seed++) {
      const random = mulberry32(seed);
      const history = play(planOpponent(squad(9), 2, 9, undefined, random).slice(0, 3));
      const rest = planOpponent(squad(10), 2, 7, history, random);
      for (const round of rest) {
        expect([...round.courts.flatMap((c) => [...c.teamA, ...c.teamB]), ...round.sittingOut].sort()).toEqual(
          squad(10).map((p) => p.id).sort(),
        );
      }
      const all = play(rest, history);
      expect(most(all.partnerCounts, squad(10))).toBe(1);
      expect(most(all.opponentCounts, squad(10))).toBeLessThanOrEqual(3);
      expect(all.gamesPlayed.p9).toBe(7);
    }
  });
});
