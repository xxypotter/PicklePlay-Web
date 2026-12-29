"use client";

import { Fragment, useActionState, useState } from "react";
import Avatar from "@/components/Avatar";
import { ActionError, useServerAction } from "@/components/useServerAction";
import type { FormState } from "@/lib/auth/types";
import { useT } from "@/lib/i18n/client";
import type { T } from "@/lib/i18n/translate";
import type { RoundPlayer } from "@/lib/sessions/queries";
import {
  restoreMatchAction,
  saveScoreAction,
  voidMatchAction,
} from "@/lib/sessions/play-actions";
import PairLabel from "./PairLabel";

export interface MatchCardData {
  id: string;
  courtLabel: string;
  teamA: RoundPlayer[];
  teamB: RoundPlayer[];
  scoreA: number | null;
  scoreB: number | null;
  completed: boolean;
  voided?: boolean;
  /** "Semi-final 1", "Gold final" — absent for an ordinary round-robin game. */
  stageLabel?: string | null;
  /** Team vs team with fixed pairs: which pair each side is, ["A1", "A3"]. */
  pairs?: readonly [string, string] | null;
}

const MAX_SCORE = 99;

/**
 * Scores are held as text, not numbers.
 *
 * Coercing on every keystroke makes the box impossible to clear and retype —
 * you end up typing "1" onto a stubborn "0" and getting "01". Text in, parsed
 * once at the edges.
 */
const clampText = (value: string) => {
  const digits = value.replace(/\D/g, "").slice(0, 2);
  return digits === "" ? "" : String(Math.min(MAX_SCORE, Number(digits)));
};

const stepFrom = (current: string, delta: number) =>
  String(Math.max(0, Math.min(MAX_SCORE, (Number.parseInt(current, 10) || 0) + delta)));

/** Always interactive — read-only matches render as compact rows in Schedule. */
export default function MatchCard({
  match,
  meId,
  canVoid = false,
  canClear = false,
  highlight = false,
  teamNames = null,
}: {
  match: MatchCardData;
  meId?: string;
  canVoid?: boolean;
  /** The organizer: 0–0 on a scored match clears it back to unplayed. */
  canClear?: boolean;
  highlight?: boolean;
  /** Team vs team: what the two teams are called, team A's first. */
  teamNames?: readonly [string, string] | null;
}) {
  const t = useT();
  const [state, action, pending] = useActionState(saveScoreAction, {} as FormState);
  const { run, pending: voiding, error: voidError } = useServerAction();
  const [a, setA] = useState(String(match.scoreA ?? 0));
  const [b, setB] = useState(String(match.scoreB ?? 0));

  /*
   * A score also arrives from other phones, and the boxes have to follow it.
   * While they stayed at 0–0, the organizer's card for a game somebody else had
   * just scored offered "Clear score", one tap away from losing the result.
   */
  const saved = `${match.scoreA}-${match.scoreB}`;
  const [shown, setShown] = useState(saved);
  if (saved !== shown) {
    setShown(saved);
    setA(String(match.scoreA ?? 0));
    setB(String(match.scoreB ?? 0));
  }

  const na = Number.parseInt(a, 10);
  const nb = Number.parseInt(b, 10);
  const bothEntered = Number.isInteger(na) && Number.isInteger(nb);
  const tied = bothEntered && na === nb;
  // 0–0 is never a result, so for the organizer it means "take this score back".
  const clearing = canClear && match.completed && na === 0 && nb === 0;

  const mine = (team: RoundPlayer[]) => team.some((p) => p.id === meId);

  // Your own team renders on top whichever side of the court you're on. A fixed
  // A/B order is how people put the numbers in the wrong row.
  const sides = mine(match.teamB)
    ? ([
        { key: "B", players: match.teamB, value: b, set: setB },
        { key: "A", players: match.teamA, value: a, set: setA },
      ] as const)
    : ([
        { key: "A", players: match.teamA, value: a, set: setA },
        { key: "B", players: match.teamB, value: b, set: setB },
      ] as const);

  if (match.voided) {
    return (
      <div className="card border border-dashed border-[var(--border)] opacity-70">
        <div className="flex items-baseline justify-between">
          <h3 className="text-base font-bold line-through">{match.courtLabel}</h3>
          <span className="text-xs font-semibold text-[var(--danger)]">
            {t("schedule.voided")}
          </span>
        </div>

        <div className="mt-2 flex items-center justify-between gap-3 text-sm line-through">
          <span className="min-w-0 flex-1 truncate">
            <Names players={match.teamA} meId={meId} />
          </span>
          <span className="shrink-0 font-mono tabular-nums">
            {match.scoreA}–{match.scoreB}
          </span>
          <span className="min-w-0 flex-1 truncate text-right">
            <Names players={match.teamB} meId={meId} />
          </span>
        </div>

        <p className="hint">{t("schedule.voidedNote")}</p>

        {canVoid ? (
          <button
            type="button"
            disabled={voiding}
            onClick={() => run(() => restoreMatchAction(match.id))}
            className="mt-2 w-full text-xs font-semibold text-[var(--accent)] underline
              disabled:opacity-50"
          >
            {voiding ? t("schedule.restoring") : t("schedule.restore")}
          </button>
        ) : null}
        <ActionError error={voidError} />
      </div>
    );
  }

  return (
    <form action={action} className={`card ${highlight ? "border-2 border-[var(--accent)]" : ""}`}>
      <div className="flex items-baseline justify-between">
        {/*
          The stage leads when there is one. On a medal night "Gold final" is
          what the match *is*; which court it happens to be on is a detail, and
          burying it beside the court name would let it pass for another game.
        */}
        <h3 className="text-base font-bold">
          {match.stageLabel ?? match.courtLabel}
          {match.stageLabel ? (
            <span className="ml-2 text-xs font-normal text-[var(--muted)]">
              {match.courtLabel}
            </span>
          ) : null}
        </h3>
        {match.completed ? (
          <span className="text-xs font-semibold text-[var(--accent)]">{t("schedule.recorded")}</span>
        ) : null}
      </div>

      <input type="hidden" name="matchId" value={match.id} />
      <input type="hidden" name="scoreA" value={a} />
      <input type="hidden" name="scoreB" value={b} />

      <div className="mt-3 flex flex-col gap-3">
        {sides.map((side) => (
          <Side
            key={side.key}
            team={teamNames?.[side.key === "A" ? 0 : 1]}
            pair={match.pairs?.[side.key === "A" ? 0 : 1]}
            players={side.players}
            meId={meId}
            value={side.value}
            onChange={(v) => side.set(clampText(v))}
            onStep={(d) => side.set((prev) => stepFrom(prev, d))}
            highlight={mine(side.players)}
            t={t}
          />
        ))}
      </div>

      {state.error ? (
        <p role="alert" className="mt-3 text-sm font-medium text-[var(--danger)]">
          {state.error}
        </p>
      ) : null}

      <button
        type="submit"
        disabled={pending || !bothEntered || (tied && !clearing)}
        className="btn-primary mt-4 disabled:opacity-40"
      >
        {pending
          ? t("common.saving")
          : clearing
            ? t("schedule.clearScore")
            : match.completed
              ? t("schedule.updateScore")
              : t("schedule.saveScore")}
      </button>

      {/* Only once someone has actually scored — 0–0 is a fresh card, not a tie. */}
      {clearing ? (
        <p className="hint text-center">{t("schedule.clearHint")}</p>
      ) : tied && na > 0 ? (
        <p className="hint text-center">{t("schedule.error.tie")}</p>
      ) : !bothEntered ? (
        <p className="hint text-center">{t("schedule.error.bothScores")}</p>
      ) : null}

      {canVoid && match.completed ? (
        <button
          type="button"
          disabled={voiding}
          onClick={() => run(() => voidMatchAction(match.id))}
          className="mt-3 w-full text-xs font-semibold text-[var(--muted)] underline
            disabled:opacity-50"
        >
          {voiding ? t("schedule.voiding") : t("schedule.void")}
        </button>
      ) : null}
      <ActionError error={voidError} />
    </form>
  );
}

function Side({
  team,
  pair,
  players,
  meId,
  value,
  onChange,
  onStep,
  highlight,
  t,
}: {
  team?: string;
  pair?: string;
  players: RoundPlayer[];
  meId?: string;
  value: string;
  onChange: (value: string) => void;
  onStep: (delta: number) => void;
  highlight: boolean;
  t: T;
}) {
  // For the score box's accessible name only; what's on screen is the list below.
  const label = t("schedule.teamJoin", { a: players[0]?.username ?? "", b: players[1]?.username ?? "" });

  return (
    <div className="flex items-center gap-2">
      {/*
        One player per line, each with their own avatar (v2.3). On one line,
        "You (Jennifer) & R…" lost the partner's name on every phone: the
        steppers take most of the row, and the "You (…)" wrapper spent the rest.
        Now each name gets the full width and truncates on its own, and the
        viewer is marked by colour, the same as the read-only rows in Schedule.
        Two 20px lines are the height of the 44px steppers, so the card does
        not grow.
      */}
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        {team ? <PairLabel team={team} pair={pair} className="text-xs text-[var(--muted)]" /> : null}
        {players.map((p) => (
          <div key={p.id} className="flex min-w-0 items-center gap-1.5">
            <Avatar username={p.username} avatar={p.avatar} size={20} />
            <span
              className={`truncate text-sm ${
                p.id === meId
                  ? "font-bold text-[var(--accent)]"
                  : highlight
                    ? "font-semibold"
                    : "font-medium text-[var(--muted)]"
              }`}
            >
              {p.username}
            </span>
          </div>
        ))}
      </div>

      <div className="flex shrink-0 items-center gap-1">
        <Step label="−" onClick={() => onStep(-1)} t={t} />
        {/* Tappable and typeable: eleven taps to record an 11 is absurd. */}
        <input
          type="text"
          inputMode="numeric"
          autoComplete="off"
          aria-label={t("schedule.scoreFor", { team: label })}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onFocus={(e) => e.target.select()}
          className="w-12 rounded-lg border border-[var(--border)] bg-[var(--surface)] py-2
            text-center font-mono text-xl font-bold tabular-nums outline-none
            focus:border-[var(--accent)]"
        />
        <Step label="+" onClick={() => onStep(1)} t={t} />
      </div>
    </div>
  );
}

/** "A & B" with the viewer's name in the accent colour, for the one-line voided row. */
function Names({ players, meId }: { players: RoundPlayer[]; meId?: string }) {
  return (
    <>
      {players.map((p, i) => (
        <Fragment key={p.id}>
          {i > 0 ? " & " : null}
          <span className={p.id === meId ? "font-bold text-[var(--accent)]" : undefined}>{p.username}</span>
        </Fragment>
      ))}
    </>
  );
}

function Step({ label, onClick, t }: { label: string; onClick: () => void; t: T }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label === "+" ? t("schedule.increase") : t("schedule.decrease")}
      className="size-11 shrink-0 rounded-xl border border-[var(--border)] text-xl font-semibold
        active:bg-[var(--accent-soft)]"
    >
      {label}
    </button>
  );
}
