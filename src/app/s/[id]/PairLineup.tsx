import Link from "next/link";
import { getT } from "@/lib/i18n/server";
import { GROUPS, pairName } from "@/lib/matchmaking/pair-games";
import { SIDES, type PairPlace } from "@/lib/sessions/lineup";

interface Player {
  playerId: string;
  username: string;
  rating: number | null;
}

/** Team vs team with fixed pairs: the line-up, the two teams side by side. */
export default async function PairLineup({
  groupPairs,
  places,
  names,
  meId,
  backHere,
  locale,
}: {
  groupPairs: number[];
  places: ReadonlyArray<PairPlace<Player>>;
  names: readonly [string, string];
  meId?: string;
  backHere: string;
  locale?: string | null;
}) {
  const t = await getT(locale);

  return groupPairs.map((_, g) => (
    <section key={g} className="card-tight mt-3 overflow-hidden">
      <h2 className="border-b border-[var(--border)] px-4 py-3 text-sm text-[var(--muted)]">
        {t("pairs.group", { name: GROUPS[g] })}
      </h2>
      <table className="w-full table-fixed text-sm">
        <thead>
          <tr className="border-b border-[var(--border)] text-left">
            <th className="w-12" />
            {names.map((name) => (
              <th key={name} className="truncate py-2 pr-3 font-semibold">{name}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {places
            .filter((p) => p.group === g + 1 && p.side === 1)
            .map(({ pair }) => (
              <tr key={pair} className="border-b border-[var(--border)] last:border-0">
                <th className="py-2.5 pl-4 text-left align-top leading-6 font-bold">{pairName(g + 1, pair)}</th>
                {SIDES.map((side) => {
                  const { players } = places.find(
                    (p) => p.side === side && p.group === g + 1 && p.pair === pair,
                  )!;
                  // Nobody yet is one line, so that a line-up still to be filled stays short.
                  const shown = players.some((p) => p) ? players : [null];
                  return (
                    <td key={side} className="py-2.5 pr-3 align-top">
                      {shown.map((p, i) =>
                        p ? (
                          <Link
                            key={i}
                            href={`/p/${p.username}?from=${encodeURIComponent(backHere)}`}
                            className="flex items-baseline justify-between gap-2 leading-6"
                          >
                            <span
                              className={`min-w-0 wrap-anywhere font-medium ${
                                p.playerId === meId ? "text-[var(--accent)]" : ""
                              }`}
                            >
                              {p.username}
                            </span>
                            <span className="shrink-0 font-mono text-xs tabular-nums text-[var(--muted)]">
                              {p.rating === null ? "—" : p.rating.toFixed(2)}
                            </span>
                          </Link>
                        ) : (
                          <span key={i} className="block leading-6 text-[var(--muted)]">
                            {t("pairs.open")}
                          </span>
                        ),
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
        </tbody>
      </table>
    </section>
  ));
}
