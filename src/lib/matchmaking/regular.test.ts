import { describe, expect, it } from "vitest";
import {
  applyRound,
  emptyHistory,
  generateRound,
  pairKey,
  type GenPlayer,
  type Round,
  type SessionHistory,
} from "./generator";
import { roundsLeft } from "./plan";
import { planRegular } from "./regular";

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

const squad = (n: number): GenPlayer[] => Array.from({ length: n }, (_, i) => ({ id: `p${i}`, rating: 3 }));

/** Play these rounds on top of `history`, then count what the players here have had. */
function after(rounds: Round[], players: GenPlayer[], history: SessionHistory = emptyHistory()) {
  let h = history;
  for (const round of rounds) {
    const playing = round.courts.flatMap((c) => [...c.teamA, ...c.teamB]);
    expect(new Set([...playing, ...round.sittingOut]).size).toBe(players.length);
    expect(playing.length + round.sittingOut.length).toBe(players.length);
    h = applyRound(h, round);
  }
  const partnered = players.flatMap((a, i) =>
    players.slice(i + 1).map((b) => h.partnerCounts[pairKey(a.id, b.id)] ?? 0),
  );
  const games = players.map((p) => h.gamesPlayed[p.id] ?? 0);
  return {
    history: h,
    most: Math.max(...partnered),
    fewest: Math.min(...partnered),
    unevenGames: Math.max(...games) - Math.min(...games),
  };
}

const SIZES = Array.from({ length: 21 }, (_, i) => i + 4);
const ids = (n: number) => squad(n).map((p) => p.id);

describe("planRegular: partner with everyone once", () => {
  it.each(SIZES)("%i players: nobody partners twice for as long as that is possible", (n) => {
    for (let courts = 1; courts <= Math.floor(n / 4); courts++) {
      const rounds = Math.min(20, roundsLeft("regular", ids(n), courts)!);
      for (let seed = 1; seed <= 3; seed++) {
        const night = planRegular(squad(n), courts, rounds, undefined, mulberry32(seed));
        expect(night).toHaveLength(rounds);
        for (const round of night) expect(round.courts).toHaveLength(courts);
        const { most, unevenGames } = after(night, squad(n));
        expect(most).toBe(1);
        expect(unevenGames).toBeLessThanOrEqual(1);
      }
    }
  });

  it.each([
    [6, 1, 9], [8, 2, 12], [9, 2, 14], [10, 2, 12], [11, 2, 14], [12, 2, 18], [12, 3, 20], [15, 3, 20],
  ])("%i players on %i courts for %i rounds: everyone partners everyone before anyone repeats", (n, courts, rounds) => {
    for (let seed = 1; seed <= 3; seed++) {
      const { fewest, most } = after(planRegular(squad(n), courts, rounds, undefined, mulberry32(seed)), squad(n));
      expect(fewest).toBeGreaterThanOrEqual(1);
      expect(most).toBeLessThanOrEqual(2);
    }
  });

  // The last column is the most rounds of four new partnerships there can be:
  // from the pairs among those who stay that haven't partnered, and at most one
  // a round for a newcomer.
  it.each([
    ["a ninth arrives", 8, 3, 9, 5], // 28 - 12 = 16, and 16 + 5 covers 5 rounds but not 6
    ["a tenth arrives", 9, 3, 10, 8], // 36 - 12 = 24, and 24 + 8 covers 8
    ["one of ten leaves", 10, 3, 9, 6], // 36 less the 9 or 10 that didn't involve them
    ["one of twelve leaves", 12, 5, 11, 7], // 55 - 25 = 30, on one court fewer
    ["nobody changes", 8, 3, 8, 4],
  ])("a rebuild goes on without a repeat for as long as it can: %s", (_, before, played, now, most) => {
    for (let seed = 1; seed <= 10; seed++) {
      const random = mulberry32(seed);
      const courts = Math.floor(before / 4);
      const start = after(planRegular(squad(before), courts, played, undefined, random), squad(before));
      expect(roundsLeft("regular", ids(now), courts, start.history)).toBe(most);

      const rest = planRegular(squad(now), courts, most, start.history, random);
      expect(rest).toHaveLength(most);
      expect(after(rest, squad(now), start.history).most).toBe(1);

      const tooFar = planRegular(squad(now), courts, most + 1, start.history, random);
      expect(after(tooFar, squad(now), start.history).most).toBe(2);
    }
  });

  it.each([[8, 2, 1], [8, 2, 5], [9, 2, 7], [12, 3, 9]])(
    "%i players on %i courts: a night of %i rounds can be added to until everyone has partnered",
    (n, courts, first) => {
      for (let seed = 1; seed <= 15; seed++) {
        const random = mulberry32(seed);
        let night = after(planRegular(squad(n), courts, first, undefined, random), squad(n));
        while (roundsLeft("regular", ids(n), courts, night.history)! > 0) {
          night = after(planRegular(squad(n), courts, 1, night.history, random), squad(n), night.history);
        }
        expect([night.fewest, night.most]).toEqual([1, 1]);
      }
    },
  );

  // Six newcomers at once leave no way to fill the rounds, and looking for one took the best part of a minute.
  it("gives up in good time when a crowd arrives late", () => {
    const random = mulberry32(2);
    const start = after(planRegular(squad(12), 3, 11, undefined, random), squad(12));
    const rest = planRegular(squad(18), 4, 8, start.history, random);
    expect(rest).toHaveLength(8);
    expect(after(rest, squad(18), start.history).most).toBeLessThanOrEqual(2);
  }, 20_000);
});

describe("planRegular: everything else is luck", () => {
  const draw = (players: GenPlayer[], history?: SessionHistory) =>
    planRegular(players, 2, 7, history, mulberry32(11));

  it("ignores gender and rating", () => {
    const plain = draw(squad(8));
    const mixed = squad(8).map((p, i): GenPlayer => ({ ...p, rating: 2 + i * 0.4, gender: i < 4 ? "male" : "female" }));
    expect(draw(mixed)).toEqual(plain);
  });

  it("ignores it in a round that has to repeat a partner, too", () => {
    const full = planRegular(squad(8), 2, 7, undefined, mulberry32(3)).reduce(applyRound, emptyHistory());
    const lopsided = { ...full, opponentCounts: { [pairKey("p0", "p1")]: 9, [pairKey("p2", "p3")]: 9 } };
    const next = (history: SessionHistory) =>
      generateRound(squad(8), 2, history, { format: "regular", random: mulberry32(4) });
    expect(next(lopsided)).toEqual(next(full));
  });

  it("ignores who has already faced whom", () => {
    const one = applyRound(emptyHistory(), planRegular(squad(8), 2, 1, undefined, mulberry32(3))[0]);
    const { opponentCounts } = one;
    expect(Object.keys(opponentCounts)).toHaveLength(8);
    const often = Object.fromEntries(Object.keys(opponentCounts).map((k) => [k, 9]));
    const next = (history: SessionHistory) => planRegular(squad(8), 2, 6, history, mulberry32(11));
    expect(next({ ...one, opponentCounts: often })).toEqual(next(one));
  });

  it("lets anyone face anyone, equally often", () => {
    const faced = new Map<string, number>();
    const random = mulberry32(21);
    for (let night = 0; night < 700; night++) {
      for (const { teamA, teamB } of planRegular(squad(8), 2, 1, undefined, random)[0].courts) {
        for (const a of teamA) for (const b of teamB) faced.set(pairKey(a, b), (faced.get(pairKey(a, b)) ?? 0) + 1);
      }
    }
    // Eight meetings a night over 28 pairs: 200 each, give or take four standard deviations.
    expect(faced.size).toBe(28);
    for (const times of faced.values()) expect(Math.abs(times - 200)).toBeLessThan(48);
  });
});
