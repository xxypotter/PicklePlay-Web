import { getT } from "@/lib/i18n/server";
import type { Side } from "@/lib/matchmaking/generator";
import type { CurrentRound } from "@/lib/sessions/queries";
import { teamRanking } from "@/lib/sessions/versus";

/**
 * Team vs team: the score by team, the one ahead first, over the players' own
 * table. This is what the event is about, so it is the first thing there.
 */
export default async function VersusScore({
  rounds,
  names,
  planned,
  mySide,
  finished,
  locale,
}: {
  rounds: CurrentRound[];
  names: readonly [string, string];
  /** How many games the event has, when some of them may not be drawn yet. */
  planned?: number;
  mySide?: Side | null;
  /** The session is over, so a game without a score isn't going to be played. */
  finished: boolean;
  locale?: string | null;
}) {
  const t = await getT(locale);
  const games = rounds.flatMap((r) => r.matches);
  const played = games.filter((m) => m.completed);
  const voided = games.filter((m) => m.voided);
  // The players' table says that there are no results yet.
  if (played.length === 0) return null;

  const { teams, tied } = teamRanking(played);
  const left = finished ? 0 : (planned ?? games.length) - voided.length - played.length;
  const winner = { team: names[teams[0].side - 1] };

  return (
    <section className="card-tight mb-3 overflow-hidden">
      <div className="flex items-center gap-3 border-b border-[var(--border)] px-4 py-3 text-xs text-[var(--muted)]">
        <span className="w-7 shrink-0">{t("standings.rank")}</span>
        <span className="flex-1">{t("standings.team")}</span>
        <span className="w-12 text-center">{t("versus.winsColumn")}</span>
        <span className="w-14 text-right">{t("versus.pointsColumn")}</span>
      </div>

      <ul>
        {teams.map((team, i) => (
          <li
            key={team.side}
            className={`flex items-center gap-3 border-b border-[var(--border)] px-4 py-3 ${
              team.side === mySide ? "bg-[var(--accent-soft)]" : ""
            }`}
          >
            <span className="w-7 shrink-0 text-center tabular-nums">
              {tied ? 1 : i === 0 ? "🥇" : "🥈"}
            </span>
            <span className="min-w-0 flex-1 truncate text-lg font-bold">{names[team.side - 1]}</span>
            <span className="w-12 shrink-0 text-center text-2xl font-bold tabular-nums text-[var(--accent)]">
              {team.wins}
            </span>
            <span className="w-14 shrink-0 text-right text-sm tabular-nums text-[var(--muted)]">
              {team.points}
            </span>
          </li>
        ))}
      </ul>

      <p className="px-4 py-3 text-center text-sm font-semibold">
        {left > 0
          ? t.plural("versus.left", left)
          : tied
            ? t("versus.tied")
            : t(teams[0].wins === teams[1].wins ? "versus.winsOnPoints" : "versus.wins", winner)}
      </p>
    </section>
  );
}
