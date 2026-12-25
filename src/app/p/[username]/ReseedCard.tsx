"use client";

import { useActionState, useState } from "react";
import type { FormState } from "@/lib/auth/types";
import { useT } from "@/lib/i18n/client";
import { reseedAction } from "@/lib/rating/reseed-actions";

export default function ReseedCard({
  currentRating,
  currentReliability,
  daysUntilAllowed,
}: {
  currentRating: number;
  /** Whole percent, as the rating page shows it. */
  currentReliability: number;
  daysUntilAllowed: number;
}) {
  const t = useT();
  const [state, action, pending] = useActionState(reseedAction, {} as FormState);
  /** No reliability given and they have some to lose: the next tap goes through. */
  const [armed, setArmed] = useState(false);
  const locked = daysUntilAllowed > 0;

  return (
    <section className="card mt-5">
      <h2 className="text-sm font-medium text-[var(--muted)]">{t("reseed.title")}</h2>
      <p className="hint">{t("reseed.hint")}</p>

      {locked ? (
        <p className="mt-3 text-sm text-[var(--muted)]">
          {t.plural("reseed.locked", daysUntilAllowed, { days: daysUntilAllowed })}
        </p>
      ) : (
        <form
          action={action}
          onSubmit={(e) => {
            // The server reads 0 and blank alike: back to provisional.
            const none = !(Number(new FormData(e.currentTarget).get("reliability")) > 0);
            const ask = none && currentReliability > 0 && !armed;
            if (ask) e.preventDefault();
            setArmed(ask);
          }}
          className="mt-4 flex flex-col gap-3"
        >
          <div className="grid grid-cols-2 gap-3">
            <label className="text-xs text-[var(--muted)]">
              {t("reseed.dupr")}
              <input
                name="rating"
                className="field mt-1"
                type="number"
                step="0.001"
                min={2}
                max={8}
                // Not filled in: this is their DUPR, which isn't the number we hold.
                placeholder={currentRating.toFixed(3)}
                required
              />
            </label>
            <label className="text-xs text-[var(--muted)]">
              {t("reseed.reliability")}
              <input
                name="reliability"
                className="field mt-1"
                type="number"
                inputMode="numeric"
                step="1"
                min={0}
                max={100}
                placeholder={t("common.optional")}
                onChange={() => setArmed(false)}
              />
            </label>
          </div>
          <p className="hint">{t("reseed.reliabilityHint")}</p>

          {state.error ? (
            <p role="alert" className="text-sm font-medium text-[var(--danger)]">
              {state.error}
            </p>
          ) : null}

          {armed ? (
            <p role="alert" className="text-sm font-medium text-[var(--danger)]">
              {t("reseed.blankWarning", { reliability: currentReliability })}
            </p>
          ) : null}

          <button type="submit" disabled={pending} className="btn-primary">
            {pending ? t("reseed.updating") : t(armed ? "reseed.submitBlank" : "reseed.submit")}
          </button>
        </form>
      )}
    </section>
  );
}
