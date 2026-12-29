"use client";

import { useActionState, useState } from "react";
import type { FormState } from "@/lib/auth/types";
import { updateSessionAction } from "@/lib/sessions/edit-actions";
import DateTimeField from "@/components/DateTimeField";
import CourtsField from "@/components/CourtsField";
import GroupPairsField from "@/components/GroupPairsField";
import LocationField, { noteForVenue } from "@/components/LocationField";
import TeamNamesField from "@/components/TeamNamesField";
import { useT } from "@/lib/i18n/client";
import MlpTeamCount from "@/components/mlp/MlpTeamCount";
import type { OfferedFormat } from "@/lib/sessions/copy";
import { courtsForFormat } from "@/lib/sessions/courts";
import { sendSessionForm } from "@/lib/sessions/send-form";
import { isTeamEvent } from "@/lib/sessions/versus";

import { maxCourtsFor, PLAYERS_PER_COURT } from "@/lib/sessions/limits";

export interface EditableSession {
  id: string;
  title: string;
  location: string | null;
  startsAtIso: string;
  courtNames: string[];
  maxPlayers: number;
  format: string;
  teamNames: string[] | null;
  groupPairs: number[] | null;
  rated: boolean;
  /** Null when this organizer may not make a session private. */
  isPrivate: boolean | null;
  notes: string | null;
  confirmed: number;
}

export default function EditForm({
  session,
  formats,
}: {
  session: EditableSession;
  /** The ones this organizer may pick. */
  formats: readonly OfferedFormat[];
}) {
  const t = useT();
  const [state, action, pending] = useActionState(updateSessionAction, {} as FormState);
  const [courts, setCourts] = useState(session.courtNames);
  const [format, setFormat] = useState(session.format);
  const [names, setNames] = useState(session.teamNames ?? []);
  const [groupPairs, setGroupPairs] = useState(session.groupPairs ?? [4]);
  const fixedPairs = format === "versus_pairs";
  const [maxPlayersText, setMaxPlayersText] = useState(String(session.maxPlayers));
  const [location, setLocation] = useState(session.location ?? "");
  const [notes, setNotes] = useState(session.notes ?? "");

  /* Picking Katy fills in its booking note; leaving Katy takes it back out.
     noteForVenue never touches anything the organizer typed themselves. */
  const changeLocation = (next: string) => {
    setLocation(next);
    setNotes((current) => noteForVenue(next, current, t("form.locationKatyNote")));
  };


  const maxCourts = maxCourtsFor(format);
  const courtCount = courts.length;
  const seatCap = Math.min(maxCourts, Math.max(1, courtCount)) * PLAYERS_PER_COURT;
  const maxPlayers = Number.parseInt(maxPlayersText, 10);
  const maxPlayersValid =
    Number.isInteger(maxPlayers) && maxPlayers >= session.confirmed && maxPlayers <= seatCap;

  return (
    <form className="flex flex-col gap-5" autoComplete="off" onSubmit={(e) => sendSessionForm(e, action)}>
      <input type="hidden" name="sessionId" value={session.id} />

      <div>
        <label className="label" htmlFor="title">
          {t("form.title")}
        </label>
        <input
          id="title"
          name="title"
          className="field"
          maxLength={80}
          defaultValue={session.title}
          required
        />
      </div>

      <div>
        <label className="label" htmlFor="location">
          {t("form.location")}
        </label>
        <LocationField name="location" value={location} onChange={changeLocation} />
      </div>

      <div>
        <label className="label" htmlFor="startsAtLocal">
          {t("form.datetime")}
        </label>
        <DateTimeField
          id="startsAtLocal"
          name="startsAtLocal"
          initialIso={session.startsAtIso}
        />
      </div>

      <CourtsField courts={courts} format={format} onChange={setCourts} />

      {/* With fixed pairs on two teams, how many can play follows from the pairs. */}
      {fixedPairs ? null : <div>
        {format === "mlp" ? <MlpTeamCount courts={courts} players={maxPlayersText} onChange={setMaxPlayersText} /> : null}
        {format === "swiss" ? <p className="hint mb-2">{t("swiss.formHint")}</p> : null}
        <label className="label" htmlFor="maxPlayers">
          {t("form.maxPlayers")}
        </label>
        <input
          id="maxPlayers"
          name="maxPlayers"
          className="field"
          type="text"
          inputMode="numeric"
          autoComplete="off"
          value={maxPlayersText}
          readOnly={format === "mlp"}
          onChange={(e) => setMaxPlayersText(e.target.value.replace(/\D/g, "").slice(0, 2))}
          required
        />
        {maxPlayersText !== "" && !maxPlayersValid ? (
          <p className="mt-1.5 text-sm font-medium text-[var(--danger)]">
            {t("form.maxPlayersFloor", { low: session.confirmed, cap: seatCap })}
          </p>
        ) : format !== "mlp" ? (
          <p className="hint">
            {t("form.maxPlayersHint", {
              perCourt: PLAYERS_PER_COURT,
              total: seatCap,
              courts: Math.min(maxCourts, Math.max(1, courtCount)),
            })}
          </p>
        ) : null}
      </div>}

      <div>
        <span className="label">{t("form.formatLabel")}</span>
        <input type="hidden" name="format" value={format} />
        <div className="flex flex-col gap-2">
          {formats.map((key) => {
            const on = key === format;
            return (
              <button
                key={key}
                type="button"
                onClick={() => {
                  setFormat(key);
                  // Mini MLP and Swiss need four courts: add to what is picked, never replace it.
                  setCourts(courtsForFormat(courts, key));
                  if (key === "mlp" && format !== "mlp") setMaxPlayersText("24");
                  // Swiss takes 6–12 pairs; eight pairs is the usual night.
                  if (key === "swiss" && format !== "swiss") {
                    const n = Number.parseInt(maxPlayersText, 10);
                    if (!(n >= 12 && n <= 24)) setMaxPlayersText("16");
                  }
                }}
                aria-pressed={on}
                className={`rounded-xl border p-3 text-left transition ${
                  on
                    ? "border-[var(--accent)] bg-[var(--accent-soft)]"
                    : "border-[var(--border)] bg-[var(--surface)]"
                }`}
              >
                <span className={`block text-sm font-semibold ${on ? "text-[var(--accent)]" : ""}`}>
                  {t(`format.short.${key}`)}
                </span>
                <span className="mt-0.5 block text-xs text-[var(--muted)]">
                  {t(`form.desc.${key}`)}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {isTeamEvent(format) ? <TeamNamesField names={names} onChange={setNames} /> : null}
      {fixedPairs ? (
        <GroupPairsField groupPairs={groupPairs} courts={courtCount} onChange={setGroupPairs} />
      ) : null}

      <div>
        <label className="label" htmlFor="notes">
          {t("form.notes")}
        </label>
        <textarea
          id="notes"
          name="notes"
          className="field"
          rows={2}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
        />
      </div>

      <label className="flex items-center gap-3 rounded-xl border border-[var(--border)] p-4">
        <input
          type="checkbox"
          name="rated"
          defaultChecked={session.rated}
          className="size-5 shrink-0 accent-[var(--accent)]"
        />
        <span>
          <span className="font-medium">{t("form.rated")}</span>
          <span className="hint block">{t("form.ratedHint")}</span>
        </span>
      </label>

      {session.isPrivate !== null ? (
        <label className="flex items-center gap-3 rounded-xl border border-[var(--border)] p-4">
          {/* Says that this form had the box, so that an empty one means "not private". */}
          <input type="hidden" name="asksPrivate" value="true" />
          <input
            type="checkbox"
            name="isPrivate"
            defaultChecked={session.isPrivate}
            className="size-5 shrink-0 accent-[var(--accent)]"
          />
          <span>
            <span className="font-medium">{t("form.private")}</span>
            <span className="hint block">{t("form.privateHint")}</span>
          </span>
        </label>
      ) : null}

      {state.error ? (
        <p role="alert" className="text-sm font-medium text-[var(--danger)]">
          {state.error}
        </p>
      ) : null}

      <button type="submit" className="btn-primary" disabled={pending}>
        {pending ? t("common.saving") : t("form.saveChanges")}
      </button>
    </form>
  );
}
