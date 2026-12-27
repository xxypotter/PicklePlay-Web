"use client";

import { useState } from "react";
import { useT } from "@/lib/i18n/client";
import {
  COURT_NAME_MAX,
  COURT_NUMBERS,
  courtProblem,
  courtTitle,
  resizeCourts,
} from "@/lib/sessions/courts";
import { maxCourtsFor, minCourtsFor } from "@/lib/sessions/limits";

const OTHER = "__other";

/**
 * How many courts, then which, both picked from lists.
 *
 * The number comes first because it answers most nights by itself: of the
 * first 56 sessions, 52 used courts 1 up to however many they had. A venue that
 * gives out 12 and 13 takes one more pick per court, and a court that isn't a
 * number has "Other name…" at the end of its list.
 */
export default function CourtsField({
  courts,
  format,
  onChange,
}: {
  courts: string[];
  format: string;
  onChange: (courts: string[]) => void;
}) {
  const t = useT();
  const max = maxCourtsFor(format);

  /* Only what this format can use, plus the number there is now: after a switch
     from a six-court format the box has to go on showing what would be sent. */
  const counts = Array.from({ length: max }, (_, i) => i + 1).filter((n) => n >= minCourtsFor(format));
  if (!counts.includes(courts.length)) counts.push(courts.length);

  const problem = courtProblem(courts, max);

  return (
    <div>
      <label className="label" htmlFor="courtCount">
        {t("form.courts")}
      </label>
      <select
        id="courtCount"
        className="field"
        value={courts.length}
        onChange={(e) => onChange(resizeCourts(courts, Number(e.target.value)))}
      >
        {counts.map((n) => (
          <option key={n} value={n}>
            {t.plural("form.courtCount", n)}
          </option>
        ))}
      </select>

      <div className="mt-2 grid grid-cols-2 gap-2">
        {courts.map((name, i) => (
          <Court
            key={i}
            name={name}
            label={t("form.courtPick", { n: i + 1, count: courts.length })}
            onChange={(next) => onChange(courts.map((c, j) => (j === i ? next : c)))}
          />
        ))}
      </div>

      {/* A name not typed yet isn't a mistake yet; Create asks for it. */}
      {problem && problem[0] !== "err.nameCourt" ? (
        <p className="mt-1.5 text-sm font-medium text-[var(--danger)]">{t(...problem)}</p>
      ) : (
        <p className="hint">{t("form.courtsSeen")}</p>
      )}
    </div>
  );
}

function Court({
  name,
  label,
  onChange,
}: {
  name: string;
  label: string;
  onChange: (name: string) => void;
}) {
  const t = useT();
  // A saved court that isn't on the list opens with its name in the box.
  const [typing, setTyping] = useState(!COURT_NUMBERS.includes(name));

  return (
    <div>
      {/* The submitted value is always this, whichever control produced it. */}
      <input type="hidden" name="courtNames" value={name} />
      <select
        className="field"
        aria-label={label}
        value={typing ? OTHER : name}
        onChange={(e) => {
          const other = e.target.value === OTHER;
          setTyping(other);
          onChange(other ? "" : e.target.value);
        }}
      >
        {COURT_NUMBERS.map((n) => (
          <option key={n} value={n}>
            {courtTitle(t, n)}
          </option>
        ))}
        <option value={OTHER}>{t("form.courtOther")}</option>
      </select>
      {typing ? (
        <input
          className="field mt-2"
          aria-label={t("form.courtName")}
          placeholder={t("form.courtName")}
          value={name}
          onChange={(e) => onChange(e.target.value)}
          maxLength={COURT_NAME_MAX}
          required
          // Only when it was just chosen, not when a saved session opens.
          autoFocus={name === ""}
        />
      ) : null}
    </div>
  );
}
