/**
 * Team vs team: every game is two players of one team against two of the other.
 *
 * What a night keeps to, the first mattering most:
 *
 *   1. games are shared evenly inside each team;
 *   2. nobody partners a teammate again while there is one they haven't had;
 *   3. everyone meets everyone on the other team, and nobody much more often
 *      than anybody else.
 *
 * Ratings, men and women have no say: a format does only what its name says.
 *
 * With eight a side on four courts all of it is possible at once in seven
 * rounds: every teammate once, all eight opponents, none of them a third time.
 * That draw is too rare to look for while people wait, so it is stored. Every
 * other shape is searched for, on top of whatever has been played.
 *
 * Pure, like the generator it builds on.
 */
import {
  emptyHistory,
  pairKey,
  shuffle,
  type Games,
  type GenPlayer,
  type Round,
  type SessionHistory,
} from "./generator";
import { evenly } from "./opponent";
import { teamSizes, versusCourts, type TeamSizes } from "./plan";

/**
 * Eight against eight, seven rounds of four games: two of team 1, then two of
 * team 2, each team numbered 0–7. The tests check that it does what it says.
 */
const EIGHT_A_SIDE = [
  ["56 30", "21 25", "07 76", "34 14"],
  ["24 37", "57 16", "31 20", "60 54"],
  ["67 32", "14 46", "25 51", "30 07"],
  ["32 63", "05 42", "46 10", "71 57"],
  ["36 65", "01 13", "54 72", "72 04"],
  ["61 17", "02 62", "53 43", "47 05"],
  ["51 60", "37 21", "04 35", "62 74"],
];

/** Each team's rounds. A round is an order of the team: the first ones play, in pairs, the rest sit out. */
type Lineups = [number[][], number[][]];

/** What has already happened tonight, by position in each team. */
interface Played {
  games: [number[], number[]];
  /** How often `partnered[team][a][b]` have partnered. */
  partnered: [number[][], number[][]];
  /** How often team 1's `a` has met team 2's `b`. */
  met: number[][];
}

/*
 * The order above, as weights. A step down it is never worth taking for any gain
 * further along. Games, partners and meetings are squared, which is smallest
 * when they are as even as they can be. On top of that, an opponent somebody
 * never meets costs more than one they meet too often. Sitting out twice in a
 * row settles what is left.
 */
const W_GAMES = 1e6;
const W_PARTNER = 1e4;
const W_MEETING = 10;
const W_MISSED = 500;
const W_TOO_OFTEN = 100;
const W_REST = 20;

const RESTARTS = 4;
/** Steps per game drawn, for each restart. A night takes about half a second, and the longest two. */
const STEPS = 4_000;
const MAX_STEPS = 160_000;
const T_START = 60;
const T_END = 0.5;

export function planVersus(
  players: GenPlayer[],
  courtCount: number,
  rounds: number,
  history: SessionHistory = emptyHistory(),
  random: () => number = Math.random,
  unplayed: Games[] = [],
): Round[] {
  const teams = ([1, 2] as const).map((side) => players.filter((p) => p.side === side)) as [
    GenPlayer[],
    GenPlayer[],
  ];
  const ids = teams.map((team) => team.map((p) => p.id)) as [string[], string[]];
  const sizes = teamSizes(players);
  const courts = versusCourts(sizes, courtCount);
  if (courts <= 0 || rounds < 1) return [];

  const count = (counts: Record<string, number>, a: string, b: string) => counts[pairKey(a, b)] ?? 0;
  const played: Played = {
    games: ids.map((team) => team.map((id) => history.gamesPlayed[id] ?? 0)) as [number[], number[]],
    partnered: ids.map((team) =>
      team.map((a) => team.map((b) => count(history.partnerCounts, a, b))),
    ) as [number[][], number[][]],
    met: ids[0].map((a) => ids[1].map((b) => count(history.opponentCounts, a, b))),
  };

  const known =
    storedDraw(sizes, courts, rounds, played, random) ??
    sameSeats(unplayed, ids, courts, rounds, random);
  const [one, two] = search(sizes, courts, rounds, played, known, random);

  return one.map((order, r) => {
    const pair = (team: 0 | 1, line: number[], k: number): [string, string] => [
      ids[team][line[2 * k]],
      ids[team][line[2 * k + 1]],
    ];
    const games = Array.from({ length: courts }, (_, k) => ({
      teamA: pair(0, order, k),
      teamB: pair(1, two[r], k),
    }));
    return {
      courts: shuffle(games, random).map((game, i) => ({ courtNo: i + 1, ...game })),
      sittingOut: [
        ...order.slice(2 * courts).map((p) => ids[0][p]),
        ...two[r].slice(2 * courts).map((p) => ids[1][p]),
      ],
    };
  });
}

/** The stored draw with its seats handed out at random, or null when this isn't that night. */
function storedDraw(
  sizes: TeamSizes,
  courts: number,
  rounds: number,
  played: Played,
  random: () => number,
): Lineups | null {
  const fits =
    sizes.every((n) => n === 8) && courts === 4 && rounds === 7 && played.games.flat().every((n) => n === 0);
  if (!fits) return null;
  const nights = shuffle(EIGHT_A_SIDE, random);
  return ([0, 1] as const).map((team) => {
    const seats = shuffle([0, 1, 2, 3, 4, 5, 6, 7], random);
    return nights.map((games) =>
      games.flatMap((game) => [...game.split(" ")[team]].map((seat) => seats[Number(seat)])),
    );
  }) as Lineups;
}

/**
 * On a rebuild, the rounds being replaced with each newcomer in the seat of
 * somebody who left. When one player takes over from another, that keeps what
 * the draw promised everybody else. Null when there are seats nobody can take.
 */
function sameSeats(
  unplayed: Games[],
  ids: [string[], string[]],
  courts: number,
  rounds: number,
  random: () => number,
): Lineups | null {
  if (unplayed.length !== rounds || unplayed.some((games) => games.length !== courts)) return null;
  const night = shuffle(unplayed, random);

  const lineups = ids.map((team, side) => {
    const seated = (games: Games) => games.flatMap((g) => g.slice(2 * side, 2 * side + 2));
    const seats = new Set(night.flatMap(seated));
    const left = [...seats].filter((id) => !team.includes(id));
    const free = shuffle(team.filter((id) => !seats.has(id)), random);
    if (left.length > free.length) return null;
    const seatOf = new Map(left.map((id, i) => [id, free[i]]));
    return night.map((games) => {
      const playing = seated(games).map((id) => team.indexOf(seatOf.get(id) ?? id));
      return [...playing, ...team.map((_, p) => p).filter((p) => !playing.includes(p))];
    });
  });
  return lineups[0] && lineups[1] ? [lineups[0], lineups[1]] : null;
}

/** The best night it can find, never worse than `known`. Simulated annealing, starting over a few times. */
function search(
  sizes: TeamSizes,
  courts: number,
  rounds: number,
  played: Played,
  known: Lineups | null,
  random: () => number,
): Lineups {
  const seats = 2 * courts;
  const meetings = played.met.flat().reduce((sum, n) => sum + n, 0) + 4 * courts * rounds;
  const fair = Math.ceil(meetings / (sizes[0] * sizes[1]));
  const square = (n: number) => n * n;
  const meetingCost = (n: number) =>
    W_MEETING * square(n) + (n === 0 ? W_MISSED : 0) + W_TOO_OFTEN * square(Math.max(0, n - fair));

  // On a new night it is known when nothing better exists. Later on it isn't.
  const fresh = played.games.flat().every((n) => n === 0);
  const perfect = fresh
    ? sizes.reduce(
        (sum, n) =>
          sum +
          W_GAMES * evenly(seats * rounds, n, square) +
          W_PARTNER * evenly(courts * rounds, (n * (n - 1)) / 2, square),
        evenly(4 * courts * rounds, sizes[0] * sizes[1], meetingCost),
      )
    : -Infinity;

  let best: Lineups | null = null;
  let bestCost = Infinity;

  for (let attempt = 0; attempt < RESTARTS && bestCost > perfect; attempt++) {
    const lineups: Lineups =
      attempt === 0 && known
        ? known
        : [takingTurns(sizes[0], seats, rounds, random), takingTurns(sizes[1], seats, rounds, random)];

    const games = played.games.map((team) => [...team]);
    const partnered = played.partnered.map((team) => team.map((row) => [...row]));
    const met = played.met.map((row) => [...row]);
    const resting = sizes.map((n) => Array.from({ length: rounds }, () => new Array<boolean>(n).fill(false)));
    let cost = met.flat().reduce((sum, n) => sum + meetingCost(n), 0);

    /** Put one team's round on the books (1), or take it off (-1). */
    const team = (side: number, r: number, d: 1 | -1) => {
      const order = lineups[side][r];
      for (let k = 0; k < seats; k += 2) {
        const [a, b] = order[k] < order[k + 1] ? [order[k], order[k + 1]] : [order[k + 1], order[k]];
        const together = partnered[side][a][b];
        cost += W_PARTNER * (square(together + d) - square(together));
        partnered[side][a][b] = together + d;
        for (const p of [a, b]) {
          cost += W_GAMES * (square(games[side][p] + d) - square(games[side][p]));
          games[side][p] += d;
        }
      }
      for (let k = seats; k < order.length; k++) {
        const p = order[k];
        const inARow = Number(resting[side][r - 1]?.[p] ?? false) + Number(resting[side][r + 1]?.[p] ?? false);
        cost += d * W_REST * inARow;
        resting[side][r][p] = d === 1;
      }
    };
    /** The same for one game's four meetings. */
    const game = (r: number, k: number, d: 1 | -1) => {
      for (const a of [lineups[0][r][2 * k], lineups[0][r][2 * k + 1]]) {
        for (const b of [lineups[1][r][2 * k], lineups[1][r][2 * k + 1]]) {
          cost += meetingCost(met[a][b] + d) - meetingCost(met[a][b]);
          met[a][b] += d;
        }
      }
    };
    const round = (side: number, r: number, d: 1 | -1) => {
      team(side, r, d);
      for (let k = 0; k < courts; k++) game(r, k, d);
    };

    for (let r = 0; r < rounds; r++) {
      team(0, r, 1);
      round(1, r, 1);
    }

    const keep = () => {
      if (cost >= bestCost) return;
      bestCost = cost;
      best = lineups.map((all) => all.map((order) => [...order])) as Lineups;
    };
    keep();

    const steps = Math.min(MAX_STEPS, STEPS * courts * rounds);
    const cooling = Math.pow(T_END / T_START, 1 / steps);
    let temperature = T_START;

    /** Try a change, and take it back unless it helps, or is luckily let through anyway. */
    const attemptMove = (off: () => void, swap: () => void, on: () => void) => {
      const before = cost;
      off(); swap(); on();
      if (cost <= before || random() < Math.exp((before - cost) / temperature)) keep();
      else { off(); swap(); on(); }
    };

    for (let step = 0; step < steps && bestCost > perfect; step++, temperature *= cooling) {
      const side = random() < 0.5 ? 0 : 1;
      const r = Math.floor(random() * rounds);
      const order = lineups[side][r];

      if (courts > 1 && random() < 0.5) {
        // Two pairs trade opponents. Who partners whom stays as it is.
        const k = Math.floor(random() * courts);
        const l = (k + 1 + Math.floor(random() * (courts - 1))) % courts;
        attemptMove(
          () => { game(r, k, -1); game(r, l, -1); },
          () => { swapAt(order, 2 * k, 2 * l); swapAt(order, 2 * k + 1, 2 * l + 1); },
          () => { game(r, k, 1); game(r, l, 1); },
        );
        continue;
      }

      // Two players change places.
      const i = Math.floor(random() * seats);
      const j = (i + 1 + Math.floor(random() * (order.length - 1))) % order.length;
      if (j < seats && Math.floor(i / 2) === Math.floor(j / 2)) continue; // partners already

      // If one of them was sitting out, they usually swap back in another round,
      // so that neither ends up with more games than before.
      const back: number[] = [];
      if (j >= seats && random() < 0.8) {
        for (let q = 0; q < rounds; q++) {
          if (resting[side][q][order[i]] && !resting[side][q][order[j]]) back.push(q);
        }
        if (back.length === 0) continue;
      }
      const q = back.length > 0 ? back[Math.floor(random() * back.length)] : null;
      const other = q === null ? null : lineups[side][q];
      const [x, y] = other ? [other.indexOf(order[i]), other.indexOf(order[j])] : [0, 0];
      attemptMove(
        () => { round(side, r, -1); if (q !== null) round(side, q, -1); },
        () => { swapAt(order, i, j); if (other) swapAt(other, x, y); },
        () => { round(side, r, 1); if (q !== null) round(side, q, 1); },
      );
    }
  }

  return best!;
}

/** A team's rounds to start from: everyone sits out in turn, and who partners whom is random. */
function takingTurns(size: number, seats: number, rounds: number, random: () => number): number[][] {
  const line = shuffle([...Array(size).keys()], random);
  return Array.from({ length: rounds }, (_, r) => {
    const from = (r * seats) % size;
    const turn = [...line.slice(from), ...line.slice(0, from)];
    return [...shuffle(turn.slice(0, seats), random), ...turn.slice(seats)];
  });
}

function swapAt(order: number[], i: number, j: number) {
  [order[i], order[j]] = [order[j], order[i]];
}
