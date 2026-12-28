import { describe, expect, it } from "vitest";
import { historyOf, type Games, type GenPlayer, type Round, type Side } from "./generator";
import { MAX_ROUNDS, planVersusRounds, versusComplete, versusCourts, versusGames } from "./plan";
import { planVersus } from "./versus";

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

const team = (side: Side, size: number): GenPlayer[] =>
  Array.from({ length: size }, (_, i) => ({ id: `${side}-${i}`, rating: 3 + i / 10, side }));
const night = (one: number, two: number) => [...team(1, one), ...team(2, two)];
const asGames = (rounds: Round[]): Games[] =>
  rounds.map((r) => r.courts.map((c) => [...c.teamA, ...c.teamB]));

/** Games, partnerships and meetings, counted from the rounds and nothing else. */
function count(rounds: Games[], players: GenPlayer[]) {
  const sides = ([1, 2] as const).map((s) => players.filter((p) => p.side === s).map((p) => p.id));
  const all = rounds.flat();
  const together = (a: string, b: string) =>
    all.filter(([a1, a2, b1, b2]) => [[a1, a2], [b1, b2]].some((t) => t.includes(a) && t.includes(b))).length;
  const against = (a: string, b: string) => all.filter((g) => g.includes(a) && g.includes(b)).length;
  return {
    games: sides.map((ids) => ids.map((id) => all.filter((g) => g.includes(id)).length)),
    partners: sides.map((ids) => ids.flatMap((a, i) => ids.slice(i + 1).map((b) => together(a, b)))),
    meetings: sides[0].flatMap((a) => sides[1].map((b) => against(a, b))),
  };
}
const spread = (xs: number[]) => Math.max(...xs) - Math.min(...xs);

function expectTeamAgainstTeam(rounds: Round[], players: GenPlayer[], courts: number) {
  const side = new Map(players.map((p) => [p.id, p.side]));
  for (const round of rounds) {
    expect(round.courts.map((c) => c.courtNo)).toEqual(Array.from({ length: courts }, (_, i) => i + 1));
    for (const { teamA, teamB } of round.courts) {
      expect(teamA.map((id) => side.get(id))).toEqual([1, 1]);
      expect(teamB.map((id) => side.get(id))).toEqual([2, 2]);
    }
    const everyone = [...round.courts.flatMap((c) => [...c.teamA, ...c.teamB]), ...round.sittingOut];
    expect([...everyone].sort()).toEqual(players.map((p) => p.id).sort());
  }
}

describe("eight a side on four courts", () => {
  it("in seven rounds: every teammate once, all eight opponents, none a third time", () => {
    const players = night(8, 8);
    for (let seed = 1; seed <= 20; seed++) {
      const rounds = planVersus(players, 4, 7, undefined, mulberry32(seed));
      expect(rounds).toHaveLength(7);
      expectTeamAgainstTeam(rounds, players, 4);
      const { games, partners, meetings } = count(asGames(rounds), players);
      expect(games.flat().every((n) => n === 7)).toBe(true);
      expect(partners.flat().every((n) => n === 1)).toBe(true);
      expect(meetings.filter((n) => n === 2)).toHaveLength(48);
      expect(meetings.filter((n) => n === 1)).toHaveLength(16);
    }
  });

  it("deals the seats at random, so it isn't the same event every time", () => {
    const first = (seed: number) => JSON.stringify(planVersus(night(8, 8), 4, 7, undefined, mulberry32(seed))[0]);
    expect(new Set([1, 2, 3, 4, 5].map(first)).size).toBe(5);
  });
});

/** Every equal pair of teams for which the app promises a complete rotation. */
const COMPLETE = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].flatMap((size) =>
  [1, 2, 3, 4]
    .filter((courts) => courts <= size / 2)
    .map((courts) => ({ size, courts, rounds: planVersusRounds([size, size], courts)! }))
    .filter(({ size, courts, rounds }) => versusComplete([size, size], courts, rounds)),
);

describe("a complete rotation", () => {
  it("is promised for these teams", () => {
    expect(COMPLETE.map((c) => `${c.size}v${c.size} on ${c.courts}: ${c.rounds}`)).toEqual([
      "2v2 on 1: 1", "3v3 on 1: 3", "4v4 on 1: 6", "4v4 on 2: 3", "5v5 on 1: 10", "6v6 on 1: 15",
      "6v6 on 3: 5", "7v7 on 3: 7", "8v8 on 2: 14", "8v8 on 4: 7", "9v9 on 2: 18", "9v9 on 3: 12",
      "9v9 on 4: 9", "10v10 on 3: 15",
    ]);
  });

  it.each(COMPLETE)("$size a side on $courts: every teammate once, everyone on the other team", ({ size, courts, rounds }) => {
    const players = night(size, size);
    const drawn = planVersus(players, courts, rounds, undefined, mulberry32(size * 10 + courts));
    expectTeamAgainstTeam(drawn, players, courts);
    const { games, partners, meetings } = count(asGames(drawn), players);
    expect(games.flat().every((n) => n === size - 1)).toBe(true);
    expect(partners.flat().every((n) => n === 1)).toBe(true);
    expect(Math.min(...meetings)).toBeGreaterThan(0);
  });
});

describe("any other two teams", () => {
  it.each([
    [8, 7, 4, 8],
    [9, 8, 4, 7],
    [8, 6, 4, 8],
    [5, 5, 2, 5],
    [8, 8, 4, 5],
    [8, 8, 3, 8],
    [12, 12, 4, 9],
    [2, 6, 3, 4],
  ])("%i against %i on %i courts, %i rounds: even games, and partners shared out", (one, two, courtCount, rounds) => {
    const players = night(one, two);
    const courts = versusCourts([one, two], courtCount);
    const drawn = planVersus(players, courtCount, rounds, undefined, mulberry32(7));
    expectTeamAgainstTeam(drawn, players, courts);
    const { games, partners } = count(asGames(drawn), players);
    for (const side of [0, 1]) {
      expect(spread(games[side])).toBeLessThanOrEqual(1);
      expect(spread(partners[side])).toBeLessThanOrEqual(1);
    }
    const { low, high } = versusGames([one, two], courtCount, rounds);
    expect([Math.min(...games.flat()), Math.max(...games.flat())]).toEqual([low, high]);
  });

  it("has nothing to draw without two people on each team", () => {
    expect(planVersus(night(8, 1), 4, 7)).toEqual([]);
    expect(planVersus(night(0, 8), 4, 7)).toEqual([]);
  });
});

describe("part way through", () => {
  const players = night(8, 8);
  const whole = asGames(planVersus(players, 4, 7, undefined, mulberry32(3)));
  const [played, unplayed] = [whole.slice(0, 3), whole.slice(3)];
  const redraw = (now: GenPlayer[], rounds: number, replaced: Games[]) => [
    ...played,
    ...asGames(planVersus(now, 4, rounds, historyOf(played, now.map((p) => p.id)), mulberry32(4), replaced)),
  ];

  it("a rebuild with the same people is as good as the night it replaces", () => {
    const { games, partners, meetings } = count(redraw(players, 4, unplayed), players);
    expect(games.flat().every((n) => n === 7)).toBe(true);
    expect(partners.flat().every((n) => n === 1)).toBe(true);
    expect(meetings.filter((n) => n === 2)).toHaveLength(48);
  });

  it("a substitute plays every round left, and nobody partners twice", () => {
    const now = [...players.filter((p) => p.id !== "1-2"), { id: "1-new", rating: 3, side: 1 as const }];
    const { games, partners } = count(redraw(now, 4, unplayed), now);
    expect(games[0].at(-1)).toBe(4);
    expect([...games[0].slice(0, -1), ...games[1]].every((n) => n === 7)).toBe(true);
    expect(Math.max(...partners.flat())).toBe(1);
  });

  it("one more round goes on top of what was played", () => {
    const { games, partners } = count(redraw(players, 1, []), players);
    expect(games.flat().every((n) => n === 4)).toBe(true);
    expect(Math.max(...partners.flat())).toBe(1);
  });
});

describe("planVersusRounds", () => {
  it.each([
    [[8, 8], 4, 7],
    [[8, 8], 3, 8], // 9 would be 6 games for some and 7 for others
    [[8, 8], 2, 14],
    [[7, 7], 4, 7], // three courts' worth of players
    [[6, 6], 4, 5],
    [[5, 5], 2, 5],
    [[4, 4], 2, 3],
  ] as const)("%j on %i courts: %i rounds, with even games", (sizes, courts, rounds) => {
    expect(planVersusRounds(sizes, courts)).toBe(rounds);
    const { low, high } = versusGames(sizes, courts, rounds);
    expect(low).toBe(high);
  });

  it("gives equal teams even games at every size, and stays inside the longest night", () => {
    for (let one = 2; one <= 12; one++) {
      for (let two = 2; two <= 12; two++) {
        for (const courts of [1, 2, 3, 4]) {
          const rounds = planVersusRounds([one, two], courts)!;
          expect(rounds).toBeGreaterThan(0);
          expect(rounds).toBeLessThanOrEqual(MAX_ROUNDS);
          const { low, high } = versusGames([one, two], courts, rounds);
          if (one === two) expect(low).toBe(high);
        }
      }
    }
  });

  it("has no answer without two people on each team", () => {
    expect(planVersusRounds([8, 1], 4)).toBeNull();
  });
});
