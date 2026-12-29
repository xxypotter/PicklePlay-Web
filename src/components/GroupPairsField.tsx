"use client";

import { useT } from "@/lib/i18n/client";
import {
  allPairGames,
  GROUPS,
  MAX_PAIRS_PER_GROUP,
  pairRounds,
} from "@/lib/matchmaking/pair-games";
import { playersIn } from "@/lib/sessions/lineup";

/**
 * Team vs team with fixed pairs: how many pairs each team has in Group A and, if
 * there is one, in Group B. The players, games and rounds all follow from that.
 */
export default function GroupPairsField({
  groupPairs,
  courts,
  onChange,
}: {
  groupPairs: readonly number[];
  courts: number;
  onChange: (groupPairs: number[]) => void;
}) {
  const t = useT();

  return (
    <div>
      <span className="label">{t("form.groupPairs")}</span>
      <div className="grid grid-cols-2 gap-2">
        {GROUPS.map((name, g) => (
          <label key={name}>
            <span className="mb-1 block text-xs text-[var(--muted)]">{t("pairs.group", { name })}</span>
            <select
              name="groupPairs"
              className="field"
              value={groupPairs[g] ?? 0}
              onChange={(e) => {
                const n = Number(e.target.value);
                onChange(g === 0 ? [n, ...groupPairs.slice(1)] : n > 0 ? [groupPairs[0], n] : [groupPairs[0]]);
              }}
            >
              {g > 0 ? <option value={0}>{t("form.noGroupB")}</option> : null}
              {Array.from({ length: MAX_PAIRS_PER_GROUP }, (_, i) => i + 1).map((n) => (
                <option key={n} value={n}>
                  {t.plural("form.pairCount", n)}
                </option>
              ))}
            </select>
          </label>
        ))}
      </div>
      <p className="hint">
        {t.plural("form.pairGames", pairRounds(groupPairs, courts), {
          players: playersIn(groupPairs),
          games: allPairGames(groupPairs).length,
          courts: t.plural("form.courtCount", courts),
        })}
      </p>
    </div>
  );
}
