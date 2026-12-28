"use client";

import { useT } from "@/lib/i18n/client";
import { TEAM_NAME_MAX, teamNamesProblem } from "@/lib/sessions/versus";

/** Team vs team: what the two teams are called. One left blank shows as Team 1 or Team 2. */
export default function TeamNamesField({
  names,
  onChange,
}: {
  names: readonly string[];
  onChange: (names: string[]) => void;
}) {
  const t = useT();
  const problem = teamNamesProblem(names);

  return (
    <div>
      <span className="label">{t("form.teamNames")}</span>
      <div className="grid grid-cols-2 gap-2">
        {[0, 1].map((i) => (
          <input
            key={i}
            name="teamNames"
            className="field"
            aria-label={t("mlp.teamDefault", { n: i + 1 })}
            placeholder={t("mlp.teamDefault", { n: i + 1 })}
            maxLength={TEAM_NAME_MAX}
            value={names[i] ?? ""}
            onChange={(e) => {
              const next = [names[0] ?? "", names[1] ?? ""];
              next[i] = e.target.value;
              onChange(next);
            }}
          />
        ))}
      </div>
      {problem ? (
        <p className="mt-1.5 text-sm font-medium text-[var(--danger)]">{t(...problem)}</p>
      ) : null}
    </div>
  );
}
