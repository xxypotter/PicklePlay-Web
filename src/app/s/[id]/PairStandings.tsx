import { getT } from "@/lib/i18n/server";
import type { Side } from "@/lib/matchmaking/generator";
import { allPairGames, GROUPS } from "@/lib/matchmaking/pair-games";
import { inGroup, pairRowsFrom, type PairPlace } from "@/lib/sessions/lineup";
import type { CurrentRound, StandingRow } from "@/lib/sessions/queries";
import { teamScore } from "@/lib/sessions/versus";
import TeamStandings from "./TeamStandings";
import VersusScore from "./VersusScore";

/**
 * Team vs team with fixed pairs: the score by team first, then each group with
 * its own score and the pairs that played in it.
 */
export default async function PairStandings({
  rounds,
  names,
  groupPairs,
  places,
  standings,
  mySide,
  meId,
  finished,
  locale,
}: {
  rounds: CurrentRound[];
  names: readonly [string, string];
  groupPairs: number[];
  places: ReadonlyArray<PairPlace<{ playerId: string; username: string }>>;
  standings: StandingRow[];
  mySide?: Side | null;
  meId?: string;
  finished: boolean;
  locale?: string | null;
}) {
  const t = await getT(locale);
  const deltaOf = new Map(standings.map((r) => [r.playerId, r.ratingDelta]));
  const games = rounds.flatMap((r) => r.matches).filter((m) => m.completed && !m.voided);
  if (games.length === 0) return <TeamStandings rows={[]} locale={locale} />;

  return (
    <>
      <VersusScore
        rounds={rounds}
        names={names}
        planned={allPairGames(groupPairs).length}
        mySide={mySide}
        finished={finished}
        locale={locale}
      />
      {groupPairs.map((_, g) => {
        const rows = pairRowsFrom(rounds, g + 1, places, deltaOf);
        return rows.length > 0 ? (
          <div key={g} className="mb-3">
            {groupPairs.length > 1 ? (
              <h2 className="mt-5 mb-2 flex items-baseline justify-between gap-3 px-1 font-semibold">
                <span className="shrink-0">{t("pairs.group", { name: GROUPS[g] })}</span>
                <span className="min-w-0 truncate text-sm">
                  {teamScore(t, names, games.filter(inGroup(g + 1)))}
                </span>
              </h2>
            ) : null}
            <TeamStandings rows={rows} meId={meId} teamNames={names} locale={locale} />
          </div>
        ) : null;
      })}
    </>
  );
}
