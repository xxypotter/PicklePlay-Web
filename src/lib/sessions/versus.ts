/**
 * Team vs team: what the two teams are called, and who is winning.
 *
 * Shared by the forms, the server and the screens, so they can't disagree. The
 * draw itself is in lib/matchmaking/versus.ts.
 */
import type { DictKey } from "@/lib/i18n/dictionaries/en";
import type { T, Values } from "@/lib/i18n/translate";
import type { Side } from "@/lib/matchmaking/generator";
import type { CurrentRound } from "./queries";

/** Two teams against each other: partners rotate in one format, and are fixed in the other. */
export const isTeamEvent = (format: string): boolean => format === "versus" || format === "versus_pairs";

export const TEAM_NAME_MAX = 20;

const tidy = (name: string) => name.normalize("NFKC").replace(/\s+/g, " ").trim();

/** One field per team, team 1 first. Blank is fine: that team is then "Team 1" or "Team 2". */
export const teamNamesFrom = (form: FormData): string[] =>
  form.getAll("teamNames").slice(0, 2).map((name) => tidy(String(name)));

/** What is wrong with these names, as the text to show, or null if nothing is. */
export function teamNamesProblem(names: readonly string[]): [DictKey, Values?] | null {
  const given = names.map(tidy).filter(Boolean);
  if (given.some((name) => name.length > TEAM_NAME_MAX)) {
    return ["err.teamNameLong", { max: TEAM_NAME_MAX }];
  }
  if (new Set(given.map((name) => name.toLowerCase())).size !== given.length) {
    return ["err.teamNamesSame"];
  }
  return null;
}

/** Both teams' names to show. */
export const teamNames = (t: T, stored: readonly string[] | null | undefined): [string, string] => [
  stored?.[0] || t("mlp.teamDefault", { n: 1 }),
  stored?.[1] || t("mlp.teamDefault", { n: 2 }),
];

/** The players the create form put on each team. */
export function sidesFrom(form: FormData): Map<string, Side> {
  const on = (side: Side) => form.getAll(`side${side}`).map((id) => [String(id), side] as const);
  return new Map([...on(1), ...on(2)]);
}

export interface TeamResult {
  side: Side;
  wins: number;
  points: number;
}

/**
 * Both teams, the one ahead first: most games won, then most points.
 *
 * Read from the games. Team 1 is always the first pair of a match (see the
 * schema), so a player who has since left still counts for the team they
 * played for.
 */
export function teamRanking(
  games: ReadonlyArray<{ scoreA: number | null; scoreB: number | null }>,
): { teams: [TeamResult, TeamResult]; tied: boolean } {
  const one: TeamResult = { side: 1, wins: 0, points: 0 };
  const two: TeamResult = { side: 2, wins: 0, points: 0 };
  for (const { scoreA, scoreB } of games) {
    if (scoreA === null || scoreB === null) continue;
    one.points += scoreA;
    two.points += scoreB;
    (scoreA > scoreB ? one : two).wins += 1;
  }
  const ahead = one.wins - two.wins || one.points - two.points;
  return { teams: ahead < 0 ? [two, one] : [one, two], tied: ahead === 0 };
}

/** "Red 15–13 Blue": team 1 first, whoever is ahead. */
export function teamScore(
  t: T,
  names: readonly [string, string],
  games: Parameters<typeof teamRanking>[0],
): string {
  const [one, two] = [...teamRanking(games).teams].sort((a, b) => a.side - b.side);
  return t("versus.score", { a: names[0], winsA: one.wins, winsB: two.wins, b: names[1] });
}

/** The name of the team each player has games for, by player id. */
export const playedFor = (
  rounds: readonly CurrentRound[],
  names: readonly [string, string],
): Map<string, string> =>
  new Map(
    rounds
      .flatMap((r) => r.matches)
      .flatMap((m) => [
        ...m.teamA.map((p) => [p.id, names[0]] as const),
        ...m.teamB.map((p) => [p.id, names[1]] as const),
      ]),
  );
