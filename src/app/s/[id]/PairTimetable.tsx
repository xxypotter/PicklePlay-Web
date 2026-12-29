import { getT } from "@/lib/i18n/server";
import { pairName, pairTimetable } from "@/lib/matchmaking/pair-games";
import { courtLabel } from "@/lib/sessions/queries";
import type { PairPlace } from "@/lib/sessions/lineup";
import PairLabel from "./PairLabel";

/**
 * Team vs team with fixed pairs, before the games are drawn: who meets whom, on
 * which court and in which round. It is known from the number of pairs alone, so
 * a captain can see it before a single name is in.
 */
export default async function PairTimetable({
  groupPairs,
  courtNames,
  places,
  names,
  meId,
  locale,
}: {
  groupPairs: number[];
  courtNames: string[];
  places: ReadonlyArray<PairPlace<{ playerId: string; username: string }>>;
  names: readonly [string, string];
  meId?: string;
  locale?: string | null;
}) {
  const t = await getT(locale);
  const side = (which: 1 | 2, group: number, pair: number) => {
    const players = places
      .find((p) => p.side === which && p.group === group && p.pair === pair)!
      .players.filter((p) => p !== null);
    const mine = players.some((p) => p.playerId === meId);
    return (
      <div className={`min-w-0 ${which === 2 ? "text-right" : ""} ${mine ? "text-[var(--accent)]" : ""}`}>
        <PairLabel
          team={names[which - 1]}
          pair={pairName(group, pair)}
          className={`font-medium ${which === 2 ? "justify-end" : ""}`}
        />
        {players.map((p) => (
          <p key={p.playerId} className="truncate text-xs text-[var(--muted)]">{p.username}</p>
        ))}
      </div>
    );
  };

  return (
    <div className="flex flex-col gap-5">
      <p className="hint text-center">{t("pairs.planned")}</p>
      {pairTimetable(groupPairs, courtNames.length).map((round, r) => (
        <section key={r}>
          <p className="round-chip w-fit">
            {t.plural("schedule.round", round.length, { index: r + 1, count: round.length })}
          </p>
          <ul className="card-tight mt-3 overflow-hidden">
            {round.map(({ group, one, two }, court) => (
              <li
                key={court}
                className="grid grid-cols-[4rem_1fr_auto_1fr] items-center gap-2 border-b
                  border-[var(--border)] px-4 py-2.5 text-sm last:border-0"
              >
                <span className="truncate text-xs text-[var(--muted)]">
                  {courtLabel(t, courtNames, court + 1)}
                </span>
                {side(1, group, one)}
                <span className="text-xs text-[var(--muted)]">{t("schedule.vs")}</span>
                {side(2, group, two)}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
