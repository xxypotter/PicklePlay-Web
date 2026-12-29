"use client";

import { ActionError, useServerAction } from "@/components/useServerAction";
import { useT } from "@/lib/i18n/client";
import { createPairGamesAction } from "@/lib/sessions/play-actions";

/**
 * Team vs team with fixed pairs: draw every game between the pairs that are
 * complete. There is no number of rounds to choose, and it is only needed once:
 * the games of a pair that fills up later come by themselves.
 */
export default function PairDraw({
  sessionId,
  games,
  all,
}: {
  sessionId: string;
  /** The games there can be so far. */
  games: number;
  /** Every pair is complete. */
  all: boolean;
}) {
  const t = useT();
  const { run, pending, error } = useServerAction();

  return (
    <div className="mt-4">
      <button
        type="button"
        disabled={pending || games === 0}
        // The list of pairs folds up, which would leave you somewhere in the first round.
        onClick={() => run(() => createPairGamesAction(sessionId), () => window.scrollTo({ top: 0 }))}
        className="btn-primary disabled:opacity-40"
      >
        {pending
          ? t("play.building")
          : games === 0
            ? t("play.createAll")
            : t.plural(all ? "pairs.create" : "pairs.createWithout", games, { count: games })}
      </button>
      <ActionError error={error} />
      {games === 0 ? <p className="hint">{t("pairs.needBoth")}</p> : null}
    </div>
  );
}
