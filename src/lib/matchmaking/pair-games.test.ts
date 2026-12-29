import { describe, expect, it } from "vitest";
import { allPairGames, pairName, pairRounds, pairTimetable, type PairGame, type Timetable } from "./pair-games";

const name = ({ group, one, two }: PairGame) => `${pairName(group, one)}-${pairName(group, two)}`;

/** The rounds each pair plays in, read from the plan and nothing else: "1 A2" is team 1's A2. */
function roundsByPair(plan: Timetable): Map<string, number[]> {
  const rounds = new Map<string, number[]>();
  plan.forEach((round, r) =>
    round.forEach(({ group, one, two }) => {
      for (const pair of [`1 ${pairName(group, one)}`, `2 ${pairName(group, two)}`]) {
        rounds.set(pair, [...(rounds.get(pair) ?? []), r + 1]);
      }
    }),
  );
  return rounds;
}
/** Rounds off between a pair's games: 0 is two in a row. */
const restsOf = (rounds: number[]) => rounds.slice(1).map((r, i) => r - rounds[i] - 1);
const doublesOf = (rounds: number[]) => restsOf(rounds).filter((off) => off === 0).length;

/** How often a pair plays two rounds in a row: on the same court, and on another one. */
function twoInARow(plan: Timetable): { stays: number; moves: number } {
  const last = new Map<string, { round: number; court: number }>();
  const count = { stays: 0, moves: 0 };
  plan.forEach((round, r) =>
    round.forEach(({ group, one, two }, court) => {
      for (const pair of [`1 ${pairName(group, one)}`, `2 ${pairName(group, two)}`]) {
        const before = last.get(pair);
        if (before?.round === r - 1) count[before.court === court ? "stays" : "moves"]++;
        last.set(pair, { round: r, court });
      }
    }),
  );
  return count;
}

/** Whatever the shape: each game once, and nobody on two courts at a time. */
function expectPlayable(plan: Timetable, groupPairs: number[], courts: number) {
  expect(plan.flat().map(name).sort()).toEqual(allPairGames(groupPairs).map(name).sort());
  expect(plan).toHaveLength(pairRounds(groupPairs, courts));
  for (const round of plan) {
    expect(round.length).toBeGreaterThan(0);
    expect(round.length).toBeLessThanOrEqual(courts);
    const pairs = [...roundsByPair([round]).values()];
    expect(pairs.every((r) => r.length === 1)).toBe(true);
  }
}

describe("four pairs in Group A and six in Group B, on five courts", () => {
  const plan = pairTimetable([4, 6], 5);
  const rounds = roundsByPair(plan);

  it("is 52 games in eleven rounds, and each pair meets its whole group across the net", () => {
    expect(plan.flat()).toHaveLength(52);
    expect(plan).toHaveLength(11);
    expectPlayable(plan, [4, 6], 5);
    expect(rounds.size).toBe(20);
    for (const [pair, played] of rounds) expect(played).toHaveLength(pair.includes("A") ? 4 : 6);
  });

  it("fills every court until the last round, which has the top two pairs of Group B", () => {
    expect(plan.map((round) => round.length)).toEqual([5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 2]);
    expect(plan[10].map(name)).toEqual(["B1-B1", "B2-B2"]);
  });

  it("plays Group A all at once, in rounds 2, 5, 7 and 9, equals last", () => {
    for (const [pair, played] of rounds) if (pair.includes("A")) expect(played).toEqual([2, 5, 7, 9]);
    expect(plan[8].map(name).sort().slice(0, 4)).toEqual(["A1-A1", "A2-A2", "A3-A3", "A4-A4"]);
  });

  it("gives every Group B pair two rounds in a row exactly once, and nobody three", () => {
    for (const [pair, played] of rounds) {
      const off = restsOf(played);
      expect(doublesOf(played), pair).toBe(pair.includes("A") ? 0 : 1);
      expect(off.some((n, i) => n === 0 && off[i + 1] === 0), pair).toBe(false);
    }
  });

  it("keeps nobody waiting for more than two rounds, and has everyone on court by round 2", () => {
    for (const [pair, played] of rounds) {
      expect(played[0], pair).toBeLessThanOrEqual(2);
      expect(Math.max(...restsOf(played)), pair).toBeLessThanOrEqual(2);
    }
  });

  it("leaves a pair that plays twice in a row on its court, nine times out of twelve", () => {
    expect(twoInARow(plan)).toEqual({ stays: 9, moves: 3 });
  });

  it("tires both teams alike: whoever comes straight off court meets a rested pair as often", () => {
    const restBefore = (pair: string, round: number) => {
      const played = rounds.get(pair)!;
      return played[0] === round ? null : round - played[played.indexOf(round) - 1] - 1;
    };
    const tired = [0, 0];
    plan.forEach((round, r) =>
      round.forEach(({ group, one, two }) => {
        const off = [`1 ${pairName(group, one)}`, `2 ${pairName(group, two)}`].map((p) => restBefore(p, r + 1));
        if (off.includes(null) || off[0] === off[1]) return;
        if (off[0] === 0) tired[0]++;
        if (off[1] === 0) tired[1]++;
      }),
    );
    expect(tired).toEqual([3, 3]);
  });
});

describe("any other shape", () => {
  it.each([
    [[4, 6], 4], [[4, 6], 3], [[4, 6], 6], [[4, 6], 1], [[5, 5], 5], [[6, 6], 6], [[8, 8], 6],
    [[4], 4], [[4], 2], [[8], 4], [[6], 5], [[2, 2], 2], [[1], 5], [[1, 1], 1], [[3, 7], 5],
  ])("%j pairs on %i courts: each game once, in as few rounds as fit", (groupPairs, courts) => {
    expectPlayable(pairTimetable(groupPairs, courts), groupPairs, courts);
  });

  // [courts, rounds, most games two in a row, longest wait]: a court fewer or more on the day.
  it.each([[4, 13, 1, 2], [6, 9, 2, 1]])(
    "rests the same event about as well on %i courts",
    (courts, rounds, doubles, wait) => {
      const plan = pairTimetable([4, 6], courts);
      expect(plan).toHaveLength(rounds);
      for (const [pair, played] of roundsByPair(plan)) {
        const off = restsOf(played);
        expect(doublesOf(played), pair).toBeLessThanOrEqual(doubles);
        expect(off.some((n, i) => n === 0 && off[i + 1] === 0), pair).toBe(false);
        expect(Math.max(...off), pair).toBeLessThanOrEqual(wait);
        expect(played[0], pair).toBeLessThanOrEqual(3);
      }
      const { stays, moves } = twoInARow(plan);
      expect(stays).toBeGreaterThanOrEqual(moves);
    },
  );

  /*
   * Games already drawn are found again by their place, and people have seen the
   * timetable days before. So neither may change from one release to the next: if
   * this fails, an event drawn before the change would get games in taken places.
   */
  it("keeps its timetables from one release to the next", () => {
    const print = (groupPairs: number[], courts: number) =>
      pairTimetable(groupPairs, courts).map((round) => round.map(name).join(" "));
    expect(print([2, 1], 3)).toMatchInlineSnapshot(`
      [
        "A1-A1 A2-A2 B1-B1",
        "A1-A2 A2-A1",
      ]
    `);
    expect(print([3, 2], 3)).toMatchInlineSnapshot(`
      [
        "A1-A1 A2-A2 A3-A3",
        "B1-B2 B2-B1",
        "A1-A3 A2-A1 A3-A2",
        "A2-A3 B1-B1 B2-B2",
        "A1-A2 A3-A1",
      ]
    `);
  });

  it("has nothing to plan without pairs or courts", () => {
    expect(pairTimetable([], 5)).toEqual([]);
    expect(pairTimetable([2], 0)).toEqual([]);
  });
});
