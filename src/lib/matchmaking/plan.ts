/**
 * How many rounds a session should actually run.
 *
 * The old suggestion was a rule of thumb — "about six games each" — which is
 * fine for a casual night and wrong for a round robin, because a round robin
 * has an exact answer that the thumb doesn't know about.
 *
 * Two conditions have to hold at once:
 *
 *   1. Even split. Each round seats `courts * 4` players, so across `r` rounds
 *      there are `r * seats` playing slots. Unless that divides by the number
 *      of players, somebody plays more games than everyone else. No generator
 *      can fix this — it is arithmetic, not scheduling.
 *
 *   2. Full coverage. "Partner with everyone once" needs n*(n-1)/2 distinct
 *      partnerships, and each round produces two per court.
 *
 * With 9 players on 2 courts both conditions land on 9 rounds: 72 slots over 9
 * players is 8 games each with exactly one bye, and 36 partnerships is exactly
 * C(9,2). Ask for 8 rounds instead and condition 1 fails — 64 slots over 9
 * players — so one player necessarily plays 8 while the other eight play 7.
 */
import { emptyHistory, pairKey, type SessionHistory, type Side } from "./generator";
import { designLength, whistRoundCount } from "./opponent";

export interface RoundPlan {
  rounds: number;
  gamesEach: number;
  /** Does every player partner every other exactly once at this length? */
  fullCoverage: boolean;
}

/** Playing slots per round, once courts are capped by who actually showed up. */
export function seatsFor(playerCount: number, courtCount: number): number {
  return Math.min(courtCount, Math.floor(playerCount / 4)) * 4;
}

/** Do the playing slots divide evenly across everyone? */
export function splitsEvenly(
  playerCount: number,
  courtCount: number,
  rounds: number,
): boolean {
  const seats = seatsFor(playerCount, courtCount);
  if (seats === 0 || playerCount === 0) return false;
  return ((rounds * seats) % playerCount) === 0;
}

/** The longest night the app draws. */
export const MAX_ROUNDS = 20;

/**
 * The round count a regular round robin wants.
 *
 * Prefers the length that completes the round robin outright. When the player
 * count makes that impossible (10 players on 2 courts needs 11.25 rounds), it
 * falls back to the nearest length that at least splits evenly, searching
 * outward from the ideal so the answer stays near a sensible session length.
 */
export function planRegularRounds(
  playerCount: number,
  courtCount: number,
): RoundPlan | null {
  const seats = seatsFor(playerCount, courtCount);
  if (seats === 0) return null;

  const games = (r: number) => (r * seats) / playerCount;

  // Two partnerships per court per round.
  const ideal = (playerCount * (playerCount - 1)) / 2 / (seats / 2);

  if (
    Number.isInteger(ideal) &&
    ideal <= MAX_ROUNDS &&
    splitsEvenly(playerCount, courtCount, ideal)
  ) {
    return { rounds: ideal, gamesEach: games(ideal), fullCoverage: true };
  }

  // Search outward from the ideal for the closest even split.
  const start = Math.max(1, Math.round(ideal));
  for (let d = 0; d <= MAX_ROUNDS; d++) {
    for (const r of d === 0 ? [start] : [start - d, start + d]) {
      if (r >= 1 && r <= MAX_ROUNDS && splitsEvenly(playerCount, courtCount, r)) {
        return { rounds: r, gamesEach: games(r), fullCoverage: false };
      }
    }
  }

  return null;
}

/** The generic "decent night" length, for formats that aren't a round robin. */
export function planCasualRounds(playerCount: number, courtCount: number): number {
  const seats = seatsFor(playerCount, courtCount);
  if (seats === 0) return 3;
  return Math.max(3, Math.min(12, Math.round((playerCount / seats) * 6)));
}

/**
 * The round count "partner once, face twice" wants.
 *
 * Where everyone can partner once and face each other exactly twice within the
 * round cap, that length, flagged `exact`. Otherwise the regular round robin's
 * answer, brought down to an even split that still keeps both limits.
 */
export function planOpponentRounds(
  playerCount: number,
  courtCount: number,
): (RoundPlan & { exact: boolean }) | null {
  const exact = whistRoundCount(playerCount, courtCount);
  if (exact !== null && exact <= MAX_ROUNDS) {
    return { rounds: exact, gamesEach: playerCount - 1, fullCoverage: true, exact: true };
  }
  const regular = planRegularRounds(playerCount, courtCount);
  if (!regular) return null;

  const longest = designLength(playerCount, courtCount) ?? MAX_ROUNDS;
  let { rounds } = regular;
  while (rounds > longest || !splitsEvenly(playerCount, courtCount, rounds)) rounds--;
  return {
    rounds,
    gamesEach: (rounds * seatsFor(playerCount, courtCount)) / playerCount,
    fullCoverage: false,
    exact: false,
  };
}

/** Team vs team: how many are here from team 1 and from team 2. */
export type TeamSizes = readonly [number, number];

export const teamSizes = (players: ReadonlyArray<{ side?: Side | null }>): TeamSizes => [
  players.filter((p) => p.side === 1).length,
  players.filter((p) => p.side === 2).length,
];

/** Games at once. Each takes two from either team, so the smaller one can be the limit. */
export const versusCourts = ([one, two]: TeamSizes, courtCount: number): number =>
  Math.min(courtCount, Math.floor(one / 2), Math.floor(two / 2));

/**
 * The round count team vs team wants: as near as possible to the one in which
 * everyone partners each teammate once (the larger team decides), while games
 * still come out even inside both teams, or at least inside one of them.
 */
export function planVersusRounds(sizes: TeamSizes, courtCount: number): number | null {
  const courts = versusCourts(sizes, courtCount);
  if (courts <= 0) return null;
  const larger = Math.max(...sizes);
  const rotation = Math.min(MAX_ROUNDS, Math.floor((larger * (larger - 1)) / 2 / courts));
  const unevenTeams = (rounds: number) =>
    sizes.filter((size) => (2 * courts * rounds) % size !== 0).length;
  return Array.from({ length: MAX_ROUNDS }, (_, i) => i + 1).sort(
    (a, b) =>
      unevenTeams(a) - unevenTeams(b) || Math.abs(a - rotation) - Math.abs(b - rotation) || a - b,
  )[0];
}

/** The fewest and the most games anyone plays in this many rounds. */
export function versusGames(
  sizes: TeamSizes,
  courtCount: number,
  rounds: number,
): { low: number; high: number } {
  const seats = 2 * versusCourts(sizes, courtCount) * rounds;
  return {
    low: Math.min(...sizes.map((size) => Math.floor(seats / size))),
    high: Math.max(...sizes.map((size) => Math.ceil(seats / size))),
  };
}

/**
 * Whether everyone partners each teammate exactly once and meets everyone on the
 * other team. Five against five on two courts is the one full rotation where
 * that can't be done: somebody always misses an opponent.
 */
export function versusComplete(sizes: TeamSizes, courtCount: number, rounds: number): boolean {
  const [size, other] = sizes;
  const courts = versusCourts(sizes, courtCount);
  return (
    size === other && rounds * courts === (size * (size - 1)) / 2 && !(size === 5 && courts === 2)
  );
}

/**
 * How many more rounds a format can keep its promise for: nobody partners
 * twice, and in "partner once, face twice" nobody meets a third time. With no
 * `history` that is the longest whole night; otherwise it is what's left of one.
 *
 * On a night under way this counts who can still partner and meet whom, so it is
 * a ceiling: past it a repeat is certain, short of it one is still possible.
 *
 * Null for the formats that promise neither.
 */
export function roundsLeft(
  format: string,
  ids: string[],
  courtCount: number,
  history: SessionHistory = emptyHistory(),
): number | null {
  const seats = seatsFor(ids.length, courtCount);
  if (seats === 0) return null;
  const spare = (most: number, counts: Record<string, number>) =>
    ids.map((a) => ids.map((b) => (a === b ? 0 : Math.max(0, most - (counts[pairKey(a, b)] ?? 0)))));
  const partners = () => roundsThatFit(spare(1, history.partnerCounts), seats, 1);

  if (format === "regular") return partners();
  if (format !== "opponent") return null;

  const design = designLength(ids.length, courtCount);
  if (design === null) return null;
  // Everyone here has played or sat out every round so far.
  const played = (history.gamesPlayed[ids[0]] ?? 0) + (history.sitOuts[ids[0]] ?? 0);
  // The design may close with a short round. Rounds added to a night never are.
  if (played === 0) return design;
  const meetings = roundsThatFit(spare(2, history.opponentCounts), seats, 2);
  return Math.max(0, Math.min(partners(), meetings, design - played));
}

/**
 * The most rounds in which everyone on court meets `perRound` people, when each
 * pair has `spare[a][b]` meetings left.
 *
 * Found by counting, two ways. Nobody can use more meetings than they have left
 * or than the rounds give them. And a late arrival may have a new meeting with
 * everybody and still only fit in `perRound` of them a round, so the few people
 * with the most left are set aside, and what the others have left among
 * themselves has to cover the rest.
 */
export function roundsThatFit(spare: number[][], seats: number, perRound: number): number {
  const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
  const people = spare
    .map((row, i) => ({ i, left: sum(row) }))
    .sort((a, b) => b.left - a.left);

  // among[k]: meetings left between the people outside the top k.
  const among = [sum(people.map((p) => p.left)) / 2];
  people.forEach(({ i }, k) => {
    among.push(among[k] - sum(people.slice(k + 1).map((q) => spare[i][q.i])));
  });

  const fits = (rounds: number) => {
    const most = people.map((p) => Math.min(rounds * perRound, p.left));
    const needed = (rounds * perRound * seats) / 2;
    let aside = 0;
    return (
      sum(most) >= 2 * needed &&
      among.every((others, k) => {
        aside += k > 0 ? most[k - 1] : 0;
        return others + aside >= needed;
      })
    );
  };

  let rounds = 0;
  while (seats > 0 && fits(rounds + 1)) rounds++;
  return rounds;
}

/**
 * Where the rebuild box starts. Before anything is played it is a whole night
 * for whoever is here now. After that, as many rounds as the rebuild throws
 * away, so the night ends when it was going to, or fewer if the format can't
 * keep its promise that long.
 */
export function rebuildLength(
  wholeNight: number,
  played: number,
  unplayed: number,
  limit: number | null,
): number {
  if (played === 0) return wholeNight;
  return Math.max(1, Math.min(unplayed || wholeNight - played, limit ?? Infinity));
}
