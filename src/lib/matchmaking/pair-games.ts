/**
 * Team vs team with fixed pairs: which games there are, and when each is played.
 *
 * Every pair meets each pair in the other team's same group once, so the games
 * are given and only their order is open. What the order keeps to, the first
 * mattering most:
 *
 *   1. as few rounds as the courts allow;
 *   2. no pair plays three rounds in a row if it can be helped, and playing two
 *      in a row is rare and shared out;
 *   3. no pair waits long between two games, starts late or is done early, and a
 *      short round comes last;
 *   4. a pair that plays two in a row stays on its court where it can, so that a
 *      court which is done can go on without waiting for players from another.
 *
 * The same number of pairs on the same courts always gives the same timetable.
 * People see it before there are any names, and a pair that turns up late finds
 * its games in the places they always had.
 */

/** Team 1's pair `one` against team 2's pair `two`, both of this group. All count from 1. */
export interface PairGame {
  group: number;
  one: number;
  two: number;
}

export const GROUPS = ["A", "B"] as const;
export const MAX_PAIRS_PER_GROUP = 8;

/** "A2": the second pair of Group A. */
export const pairName = (group: number, pair: number): string => `${GROUPS[group - 1]}${pair}`;

/**
 * Four pairs in Group A and six in Group B, on five courts: 52 games in eleven
 * rounds, each written court by court. "B25" is team 1's B2 against team 2's B5.
 *
 * Group A plays all at once, in rounds 2, 5, 7 and 9. Each Group B pair plays
 * two rounds in a row exactly once, nobody waits more than two, and 1 v 1 and
 * 2 v 2 come last. Of those twelve times two in a row, nine are on one court.
 * The tests check all of it.
 */
const FOUR_AND_SIX = [
  "B25 B31 B46 B53 B64",
  "A34 A41 A23 B12 A12",
  "B51 B24 B43 B35 B66",
  "B52 B14 B23 B45 B61",
  "A31 B36 A24 A42 A13",
  "B54 B32 B13 B41 B65",
  "A21 B26 A14 A43 A32",
  "B42 B56 B63 B15 B34",
  "A11 B21 A44 A33 A22",
  "B16 B62 B55 B33 B44",
  "B11 B22",
].map((round) =>
  round.split(" ").map(
    ([letter, one, two]): PairGame => ({
      group: letter === "A" ? 1 : 2,
      one: Number(one),
      two: Number(two),
    }),
  ),
);

/** Every game of an event with this many pairs on each team in each group. */
export const allPairGames = (groupPairs: readonly number[]): PairGame[] =>
  groupPairs.flatMap((size, g) =>
    Array.from({ length: size * size }, (_, i) => ({
      group: g + 1,
      one: Math.floor(i / size) + 1,
      two: (i % size) + 1,
    })),
  );

/**
 * The fewest rounds an event fits in. A pair can only be on one court at a time,
 * so it is never fewer than the games of a pair: one against each in its group.
 */
export const pairRounds = (groupPairs: readonly number[], courts: number): number =>
  Math.max(Math.ceil(allPairGames(groupPairs).length / courts), ...groupPairs);

export type Timetable = ReadonlyArray<readonly PairGame[]>;

/** Each worked out once: a search takes a moment, and every view of the page asks. */
const known = new Map<string, Timetable>([["4+6 on 5", FOUR_AND_SIX]]);

/** The rounds in order, each listing its games by court. */
export function pairTimetable(groupPairs: readonly number[], courts: number): Timetable {
  if (groupPairs.length === 0 || courts < 1) return [];
  const shape = `${groupPairs.join("+")} on ${courts}`;
  if (!known.has(shape)) known.set(shape, byCourt(search(groupPairs, courts)));
  return known.get(shape)!;
}

/** Deals each round out to the courts, whoever was just on one first. */
function byCourt(rounds: Timetable): Timetable {
  const dealt: PairGame[][] = [];
  for (const round of rounds) {
    const left = [...round];
    const stays = round.map((_, court) => {
      const last = dealt.at(-1)?.[court];
      const next = left.findIndex(
        (game) => last?.group === game.group && (last.one === game.one || last.two === game.two),
      );
      return next < 0 ? undefined : left.splice(next, 1)[0];
    });
    dealt.push(stays.map((game) => game ?? left.shift()!));
  }
  return dealt;
}

/*
 * The order above, as weights. Squares share a cost out: two pairs with one
 * double each come cheaper than one pair with two.
 */
const W_EMPTY_COURT = 10;
const W_THREE_IN_A_ROW = 400;
const W_TWO_IN_A_ROW = 5;
const W_WAIT_OF_TWO = 3;
const W_LONGER_WAIT = 60;
const W_LATE_OR_EARLY = 15;
const W_TIRED_AGAINST_RESTED = 1;
const W_TOO_MANY = 1000;

const STEPS = 60_000;
const T_START = 40;
const T_END = 0.3;

/**
 * Start from any order that fits, then keep exchanging games between two rounds.
 *
 * Moving one game from round x to round y puts its pairs on two courts at once,
 * so their games in y have to come back to x, and so on until it works out. That
 * chain is the smallest exchange there is, and a chain is never a dead end.
 */
function search(groupPairs: readonly number[], courts: number): Timetable {
  const random = seeded(1);
  const games = allPairGames(groupPairs);
  const rounds = pairRounds(groupPairs, courts);

  const numbers = new Map<string, number>();
  const pairNumber = (key: string) => {
    if (!numbers.has(key)) numbers.set(key, numbers.size);
    return numbers.get(key)!;
  };
  const pairsOf = games.map(({ group, one, two }) => [
    pairNumber(`1:${group}:${one}`),
    pairNumber(`2:${group}:${two}`),
  ]);

  /** `plays[pair][round]` is the game, or -1. */
  const plays = Array.from({ length: numbers.size }, () => new Array<number>(rounds).fill(-1));
  const roundOf = new Array<number>(games.length).fill(-1);
  const inRound = new Array<number>(rounds).fill(0);

  const put = (game: number, round: number) => {
    roundOf[game] = round;
    inRound[round]++;
    for (const pair of pairsOf[game]) plays[pair][round] = game;
  };
  /** These games all belong to round x or y, and change to the other one. */
  const exchange = (chain: readonly number[], x: number, y: number) => {
    const to = chain.map((game) => (roundOf[game] === x ? y : x));
    for (const game of chain) {
      inRound[roundOf[game]]--;
      for (const pair of pairsOf[game]) plays[pair][roundOf[game]] = -1;
    }
    chain.forEach((game, i) => put(game, to[i]));
  };
  /** The games in rounds x and y that hang together with this pair's. */
  const chainFrom = (pair: number, x: number, y: number): number[] => {
    const chain = new Set<number>();
    const open = [pair];
    while (open.length > 0) {
      const next = open.pop()!;
      for (const game of [plays[next][x], plays[next][y]]) {
        if (game < 0 || chain.has(game)) continue;
        chain.add(game);
        open.push(...pairsOf[game]);
      }
    }
    return [...chain];
  };

  // An order that fits. Where the two pairs of a game have no free round in
  // common, a chain makes one: the other team is never at its far end.
  for (let game = 0; game < games.length; game++) {
    const [a, b] = pairsOf[game];
    const both = plays[a].findIndex((g, r) => g < 0 && plays[b][r] < 0);
    if (both >= 0) put(game, both);
    else {
      const x = plays[a].indexOf(-1);
      exchange(chainFrom(b, x, plays[b].indexOf(-1)), x, plays[b].indexOf(-1));
      put(game, x);
    }
  }
  // No more games than courts. Between a fuller and an emptier round there is
  // always a chain that takes one across.
  while (Math.max(...inRound) > courts) {
    const x = inRound.indexOf(Math.max(...inRound));
    const y = inRound.indexOf(Math.min(...inRound));
    const across = plays
      .map((_, pair) => chainFrom(pair, x, y))
      .find((chain) => chain.filter((game) => roundOf[game] === x).length * 2 > chain.length)!;
    exchange(across, x, y);
  }

  /** Two rounds off are fine; each one more is worse than the last. */
  const longer = (off: number) => Math.max(0, off - 2) ** 2;

  const cost = () => {
    let total = 0;
    /** Rounds off before each game; -1 for a pair's first. */
    const rest = new Array<[number, number]>(games.length);
    for (let g = 0; g < games.length; g++) rest[g] = [-1, -1];

    for (let pair = 0; pair < plays.length; pair++) {
      let last = -1;
      let running = 0;
      let doubles = 0;
      let waits = 0;
      for (let r = 0; r < rounds; r++) {
        const game = plays[pair][r];
        if (game < 0) {
          running = 0;
          continue;
        }
        if (++running >= 3) total += W_THREE_IN_A_ROW;
        const off = r - last - 1;
        if (last < 0) total += W_LATE_OR_EARLY * longer(off);
        else {
          rest[game][pairsOf[game][0] === pair ? 0 : 1] = off;
          if (off === 0) doubles++;
          else if (off === 2) waits++;
          total += W_LONGER_WAIT * longer(off);
        }
        last = r;
      }
      total += W_LATE_OR_EARLY * longer(rounds - 1 - last);
      total += W_TWO_IN_A_ROW * doubles * doubles + W_WAIT_OF_TWO * waits * waits;
    }
    for (const [a, b] of rest) {
      if (a >= 0 && b >= 0 && Math.min(a, b) === 0 && a !== b) total += W_TIRED_AGAINST_RESTED;
    }
    for (let r = 0; r < rounds; r++) {
      total += W_TOO_MANY * Math.max(0, inRound[r] - courts);
      if (r < rounds - 1) total += W_EMPTY_COURT * Math.max(0, courts - inRound[r]);
    }
    return total;
  };

  let now = cost();
  let best = now;
  let kept = [...roundOf];

  const cooling = Math.pow(T_END / T_START, 1 / STEPS);
  let temperature = T_START;
  for (let step = 0; step < STEPS && rounds > 1; step++, temperature *= cooling) {
    const x = Math.floor(random() * rounds);
    const y = (x + 1 + Math.floor(random() * (rounds - 1))) % rounds;
    const some = () => chainFrom(Math.floor(random() * plays.length), x, y);
    // One chain, two of them, or the two rounds as they are the other way round.
    const kind = random();
    const chain =
      kind < 0.15
        ? roundOf.flatMap((round, game) => (round === x || round === y ? [game] : []))
        : kind < 0.5
          ? [...new Set([...some(), ...some()])]
          : some();
    if (chain.length === 0) continue;

    exchange(chain, x, y);
    const next = cost();
    if (next > now && random() >= Math.exp((now - next) / temperature)) {
      exchange(chain, x, y);
      continue;
    }
    now = next;
    if (now < best && Math.max(...inRound) <= courts) {
      best = now;
      kept = [...roundOf];
    }
  }

  return Array.from({ length: rounds }, (_, r) =>
    games
      .filter((_, game) => kept[game] === r)
      .sort((a, b) => a.group - b.group || a.one - b.one),
  );
}

/** The same numbers every time (mulberry32). */
function seeded(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
