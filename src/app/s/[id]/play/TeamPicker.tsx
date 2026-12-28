"use client";

import { ActionError, useServerAction } from "@/components/useServerAction";
import { useT } from "@/lib/i18n/client";
import type { Side } from "@/lib/matchmaking/generator";
import { setSideAction } from "@/lib/sessions/actions";

export interface TeamPlayer {
  playerId: string;
  username: string;
  side: Side | null;
  /** Has a game in the draw, for the team they are on. */
  drawn: boolean;
}

/**
 * Team vs team: who is on which team, among the people here.
 *
 * Somebody new gets a button for each team. After that, one tap on a name moves
 * it across. Whoever has games stays, because the results count for the team
 * they played them for; the server holds to that as well.
 */
export default function TeamPicker({
  sessionId,
  names,
  players,
  scored,
}: {
  sessionId: string;
  names: readonly [string, string];
  players: TeamPlayer[];
  /** A game has a result, so there is no going back to setup. */
  scored: boolean;
}) {
  const t = useT();
  const { run, pending, error } = useServerAction();
  const move = (playerId: string, side: Side) => run(() => setSideAction(sessionId, playerId, side));

  const waiting = players.filter((p) => !p.side);
  const drawn = players.some((p) => p.drawn);

  return (
    // Out of the way once the draw is made, until somebody new needs a team.
    <details className="card mt-3" open={!drawn || waiting.length > 0}>
      <summary className="cursor-pointer text-sm font-medium text-[var(--muted)]">
        {t("play.teamsTitle")}
      </summary>
      <p className="hint">
        {t(scored ? "play.teamsFixed" : drawn ? "play.teamsDrawn" : "play.teamsHint")}
      </p>

      {waiting.length > 0 ? (
        <div className="mt-3">
          <p className="text-sm font-semibold text-[var(--accent)]">
            {t("versus.teamCount", { team: t("versus.noTeam"), count: waiting.length })}
          </p>
          <ul className="mt-2 flex flex-col gap-2">
            {waiting.map((p) => (
              <li key={p.playerId} className="grid grid-cols-3 items-center gap-2">
                <span className="truncate text-sm font-medium">{p.username}</span>
                {([1, 2] as const).map((side) => (
                  <button
                    key={side}
                    type="button"
                    disabled={pending}
                    onClick={() => move(p.playerId, side)}
                    className="truncate rounded-xl border border-[var(--accent)] px-2 py-2.5 text-sm
                      font-semibold text-[var(--accent)] disabled:opacity-50"
                  >
                    {names[side - 1]}
                  </button>
                ))}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <ActionError error={error} />

      <div className="mt-3 grid grid-cols-2 gap-2">
        {([1, 2] as const).map((side) => {
          const team = players.filter((p) => p.side === side);
          return (
            <div key={side} className="min-w-0">
              <p className="truncate text-sm font-semibold">
                {t("versus.teamCount", { team: names[side - 1], count: team.length })}
              </p>
              <ul className="mt-2 flex flex-col gap-2">
                {team.map((p) => (
                  <li key={p.playerId}>
                    <button
                      type="button"
                      disabled={pending || p.drawn}
                      onClick={() => move(p.playerId, side === 1 ? 2 : 1)}
                      className="w-full truncate rounded-xl border border-[var(--border)] px-3 py-2.5
                        text-left text-sm active:bg-[var(--surface-2)] disabled:opacity-60"
                    >
                      {p.username}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          );
        })}
      </div>
    </details>
  );
}
