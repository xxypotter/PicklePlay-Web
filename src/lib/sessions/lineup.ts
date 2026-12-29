/**
 * Team vs team with fixed pairs: who sits where, and what that makes possible.
 *
 * Each team has the same groups with the same number of pairs, and every pair two
 * seats. Shared by the server and the screens, so they can't disagree about who
 * is a pair. When the games are played is in lib/matchmaking/pair-games.ts.
 */
import type { Side } from "@/lib/matchmaking/generator";
import {
  allPairGames,
  MAX_PAIRS_PER_GROUP,
  pairName,
  type PairGame,
} from "@/lib/matchmaking/pair-games";
import type { CurrentRound, RoundMatch } from "./queries";
import type { TeamRow } from "./team-view";

export const SIDES = [1, 2] as const;

/** A place in a team. Seats 1 and 2 are the group's first pair, 3 and 4 its second. */
export interface Seat {
  side: Side;
  group: number;
  seat: number;
}

/** The seat as a sign-up has it. */
export interface SeatRow {
  side: Side | null;
  groupNo: number | null;
  seatNo: number | null;
}

/** Whether an event of this size has such a seat. */
export const isSeat = (groupPairs: readonly number[], { side, group, seat }: Seat): boolean =>
  (side === 1 || side === 2) &&
  Number.isInteger(group) &&
  Number.isInteger(seat) &&
  seat >= 1 &&
  seat <= 2 * (groupPairs[group - 1] ?? 0);

/** One pair on one team: its two seats, and who is in them. */
export interface PairPlace<P> {
  side: Side;
  group: number;
  pair: number;
  players: [P | null, P | null];
}

/** Every pair of the event, Group A first, team 1's before team 2's. */
export function pairPlaces<P extends SeatRow>(
  groupPairs: readonly number[],
  people: readonly P[],
): PairPlace<P>[] {
  const at = (side: Side, group: number, seat: number) =>
    people.find((p) => p.side === side && p.groupNo === group && p.seatNo === seat) ?? null;
  return groupPairs.flatMap((size, g) =>
    Array.from({ length: size }, (_, i) => i + 1).flatMap((pair) =>
      SIDES.map((side) => ({
        side,
        group: g + 1,
        pair,
        players: [at(side, g + 1, 2 * pair - 1), at(side, g + 1, 2 * pair)] as [P | null, P | null],
      })),
    ),
  );
}

/** Signed up, but in no pair. A seat the event no longer has counts as none. */
export const withoutPair = <P extends SeatRow>(groupPairs: readonly number[], people: readonly P[]): P[] =>
  people.filter(
    ({ side, groupNo, seatNo }) =>
      !side || !groupNo || !seatNo || !isSeat(groupPairs, { side, group: groupNo, seat: seatNo }),
  );

export const isWhole = <P>({ players }: PairPlace<P>): boolean => players.every((p) => p !== null);

/** Who plays a game: team 1's two, then team 2's. Null while one of its pairs is short of a player. */
export function playersOf<P>(places: readonly PairPlace<P>[], { group, one, two }: PairGame): [P, P, P, P] | null {
  const four = SIDES.flatMap(
    (side) =>
      places.find((p) => p.side === side && p.group === group && p.pair === (side === 1 ? one : two))?.players ?? [],
  );
  return four.length === 4 && four.every((p) => p !== null) ? (four as [P, P, P, P]) : null;
}

/** The games there can be so far: those between pairs that have both players. */
export const playableGames = <P>(groupPairs: readonly number[], places: readonly PairPlace<P>[]): PairGame[] =>
  allPairGames(groupPairs).filter((game) => playersOf(places, game));

/** "A1-A3", as it is kept with the game (`matches.pair_game`). */
export const pairGameText = ({ group, one, two }: PairGame): string =>
  `${pairName(group, one)}-${pairName(group, two)}`;

/** ["A1", "A3"]: what the two pairs of a game are called. */
export const pairNamesOf = (pairGame: string): [string, string] =>
  pairGame.split("-") as [string, string];

/** The pairs per group the form sends: one number each, Group B's 0 when there is none. */
export function groupPairsFrom(form: FormData): number[] | null {
  const sizes = form.getAll("groupPairs").map(Number);
  const given = sizes.at(-1) === 0 ? sizes.slice(0, -1) : sizes;
  return given.length >= 1 &&
    given.length <= 2 &&
    given.every((n) => Number.isInteger(n) && n >= 1 && n <= MAX_PAIRS_PER_GROUP)
    ? given
    : null;
}

/** Two teams of pairs. */
export const playersIn = (groupPairs: readonly number[]): number =>
  4 * groupPairs.reduce((sum, n) => sum + n, 0);

/** The games of one group, by what is kept with them. */
export const inGroup = (group: number) => (m: Pick<RoundMatch, "pairs">) =>
  m.pairs?.[0].startsWith(pairName(group, 1)[0]) ?? false;

/**
 * One group's table: every pair that has played, by wins, then points won and lost.
 *
 * A pair's record is its own, whoever played: a substitute goes on with what the
 * pair had. The names are those who are in it now.
 */
export function pairRowsFrom(
  rounds: readonly CurrentRound[],
  group: number,
  places: ReadonlyArray<PairPlace<{ playerId: string; username: string }>>,
  deltaOf: ReadonlyMap<string, number | null>,
): TeamRow[] {
  const games = rounds.flatMap((r) => r.matches).filter(inGroup(group));
  const avatars = new Map(games.flatMap((m) => [...m.teamA, ...m.teamB]).map((p) => [p.id, p.avatar]));
  return places
    .filter((place) => place.group === group)
    .flatMap((place): TeamRow[] => {
      const name = pairName(group, place.pair);
      const own = games.filter((m) => m.completed && m.pairs?.[place.side - 1] === name);
      if (own.length === 0) return [];
      const row: TeamRow = {
        team: `${place.side}:${name}`,
        pair: { side: place.side, name },
        players: place.players.flatMap((p) =>
          p ? [{ id: p.playerId, username: p.username, avatar: avatars.get(p.playerId) ?? null }] : [],
        ),
        wins: 0,
        losses: 0,
        pointsFor: 0,
        pointsAgainst: 0,
        deltas: [],
        placement: null,
      };
      row.deltas = row.players.map(({ id, username }) => ({ id, username, delta: deltaOf.get(id) ?? null }));
      for (const { scoreA, scoreB } of own) {
        if (scoreA === null || scoreB === null) continue;
        const [mine, theirs] = place.side === 1 ? [scoreA, scoreB] : [scoreB, scoreA];
        if (mine > theirs) row.wins++;
        else row.losses++;
        row.pointsFor += mine;
        row.pointsAgainst += theirs;
      }
      return [row];
    })
    .sort(
      (x, y) =>
        y.wins - x.wins ||
        y.pointsFor - y.pointsAgainst - (x.pointsFor - x.pointsAgainst) ||
        y.pointsFor - x.pointsFor ||
        (x.team < y.team ? -1 : 1),
    );
}
