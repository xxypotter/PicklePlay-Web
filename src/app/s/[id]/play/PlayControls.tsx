"use client";

import { useState } from "react";
import { useT } from "@/lib/i18n/client";
import {
  planCasualRounds,
  planOpponentRounds,
  planRegularRounds,
  seatsFor,
  splitsEvenly,
  type ExactOnMixed,
} from "@/lib/matchmaking/plan";
import {
  addPlayerAction,
  removePlayerAction,
  setAttendanceAction,
  setPartnerAction,
} from "@/lib/sessions/actions";
import PlayerSearch from "@/components/PlayerSearch";
import { ActionError, useServerAction } from "@/components/useServerAction";
import { matchPlayers } from "@/lib/players/search";
import {
  addFinalsAction,
  addMedalRoundAction,
  deleteSessionAction,
  discardRoundAction,
  endSessionAction,
  generateAllRoundsAction,
  generateRoundAction,
  rebuildMatchupsAction,
  reopenSessionAction,
  startSessionAction,
} from "@/lib/sessions/play-actions";

/**
 * A mixed night of "partner once, face twice" has two honest draws, and the
 * organizer picks: keep two men off two women (the default, drawn like the
 * regular round robin), or the exact design, with the price said up front.
 */
function MixedChoice({
  exact,
  onChange,
  info,
}: {
  exact: boolean;
  onChange: (exact: boolean) => void;
  info: ExactOnMixed;
}) {
  const t = useT();
  return (
    <div className="mb-4">
      <p className="label">{t("play.mixed.label")}</p>
      <div className="grid grid-cols-2 gap-2">
        {[false, true].map((value) => (
          <button
            key={String(value)}
            type="button"
            aria-pressed={exact === value}
            onClick={() => onChange(value)}
            className={`rounded-xl border px-3 py-2.5 text-sm font-medium ${
              exact === value
                ? "border-[var(--accent)] bg-[var(--accent)]/10 text-[var(--accent)]"
                : "border-[var(--border)] bg-[var(--surface)]"
            }`}
          >
            {t(value ? "play.mixed.exact" : "play.mixed.coed")}
          </button>
        ))}
      </div>
      <p className="hint">
        {exact
          ? t("play.mixed.exactHint", { clashes: info.clashes, games: info.games })
          : t("play.mixed.coedHint")}
      </p>
    </div>
  );
}

export function GenerateRoundButton({
  sessionId,
  attendingCount,
  courtCount,
  roundsSoFar,
  format,
  pairs = Infinity,
  mixed = false,
  exactMixed = null,
}: {
  sessionId: string;
  attendingCount: number;
  courtCount: number;
  roundsSoFar: number;
  format: string;
  /** Fixed partners: complete pairs among the players here. Two are needed. */
  pairs?: number;
  /** Two or more men and two or more women here (matchmaking/gender mixedRoster). */
  mixed?: boolean;
  /** On such a night, what the exact draw would cost; null when there isn't one. */
  exactMixed?: ExactOnMixed | null;
}) {
  const t = useT();
  const { run, pending, error } = useServerAction();
  const [armed, setArmed] = useState(false);
  const [wantsExact, setWantsExact] = useState(false);
  const exact = wantsExact && exactMixed !== null;
  const tooFew = attendingCount < 4;
  // Fixed partners plays pairs: four unpaired people are not two teams.
  const needPairs = format === "fixed" && pairs < 2;

  // A round robin has an exact right length; other formats get a rule of
  // thumb. Either way the organizer can override it.
  const seats = seatsFor(attendingCount, courtCount);
  // On a mixed night "partner once, face twice" draws like the regular round
  // robin (see createAllRounds) unless the organizer picks the exact design,
  // so suggest and describe whichever it will be.
  const opponentMixed = format === "opponent" && mixed && !exact;
  const plan =
    format === "regular" || opponentMixed
      ? planRegularRounds(attendingCount, courtCount)
      : format === "opponent"
        ? planOpponentRounds(attendingCount, courtCount)
        : null;
  // The full opponent-balanced design: everyone plays n − 1 games, even when
  // the courts leave the last round short, so the usual even-split arithmetic
  // (which assumes every round full) doesn't apply.
  const whist = plan !== null && "exact" in plan && plan.exact;
  const suggested = plan?.rounds ?? planCasualRounds(attendingCount, courtCount);

  // Text, not a number: coercing every keystroke made the box impossible to
  // clear and retype.
  const [roundsText, setRoundsText] = useState(String(suggested));
  // The exact design has one length, so there is nothing to type.
  const rounds = exact ? exactMixed.rounds : Number.parseInt(roundsText, 10);
  const roundsValid = Number.isInteger(rounds) && rounds >= 1 && rounds <= 20;

  const gamesEach = seats > 0 && roundsValid ? (rounds * seats) / attendingCount : null;
  const byesEach = gamesEach === null ? 0 : rounds - gamesEach;
  // Flag this before the night rather than after. An uneven split is
  // arithmetic — no amount of clever scheduling rescues it.
  const whistLength = whist && rounds === plan.rounds;
  const uneven =
    !whistLength && roundsValid && seats > 0 && !splitsEvenly(attendingCount, courtCount, rounds);

  if (tooFew) {
    return (
      <p className="hint mt-4">{t("play.tooFew")}</p>
    );
  }

  if (roundsSoFar === 0) {
    return (
      <div className="mt-4">
        {exactMixed ? (
          <MixedChoice exact={exact} onChange={setWantsExact} info={exactMixed} />
        ) : null}
        <label className="label" htmlFor="roundCount">
          {t("play.howManyRounds")}
        </label>
        <div className="flex items-center gap-3">
          <input
            id="roundCount"
            type="text"
            inputMode="numeric"
            autoComplete="off"
            value={exact ? String(rounds) : roundsText}
            disabled={exact}
            onChange={(e) => setRoundsText(e.target.value.replace(/\D/g, "").slice(0, 2))}
            className="field w-24 disabled:opacity-60"
          />
          <button
            type="button"
            disabled={pending || !roundsValid || needPairs}
            onClick={() => run(() => generateAllRoundsAction(sessionId, rounds, exact))}
            className="btn-primary flex-1 disabled:opacity-40"
          >
            {pending ? t("play.building") : t("play.createAll")}
          </button>
        </div>
        <ActionError error={error} />
        <p
          className={`hint ${
            !roundsValid || needPairs ? "text-[var(--danger)]" : uneven ? "text-[var(--accent)]" : ""
          }`}
        >
          {needPairs ? (
            t("play.partnersNeedTwo")
          ) : !roundsValid ? (
            t("play.rounds.invalid")
          ) : whistLength ? (
            rounds > plan.gamesEach
              ? t("play.rounds.whist", { games: plan.gamesEach, byes: rounds - plan.gamesEach })
              : t("play.rounds.whistNoBye", { games: plan.gamesEach })
          ) : uneven ? (
            <>
              {t("play.rounds.uneven", {
                rounds,
                players: attendingCount,
                high: Math.ceil(gamesEach!),
                low: Math.floor(gamesEach!),
              })}
              {plan ? t("play.rounds.unevenFix", { suggested: plan.rounds }) : ""}
            </>
          ) : (
            <>
              {byesEach > 0
                ? t("play.rounds.evenBye", { games: gamesEach!, byes: byesEach })
                : t("play.rounds.even", { games: gamesEach! })}
              {plan && rounds === plan.rounds && plan.fullCoverage
                ? t("play.rounds.full")
                : t("play.rounds.more")}
            </>
          )}
        </p>
        {opponentMixed && !exactMixed ? <p className="hint">{t("play.rounds.opponentMixed")}</p> : null}
      </div>
    );
  }

  /*
   * Two taps, like ending or deleting a session.
   *
   * Adding a round is easy to read as harmless, so it sat as a single tap next
   * to the score cards — and an organizer put an unwanted round on a live night
   * with one stray press. It isn't destructive, but it does change the schedule
   * everyone is playing to, and undoing it means finding Discard on the last
   * round. Cheaper to ask first.
   */
  return (
    <div className="mt-4">
      <button
        type="button"
        disabled={pending || needPairs}
        onClick={() => {
          if (!armed) {
            setArmed(true);
            return;
          }
          // Disarm after it lands, or the button sits in its confirmed state
          // and the *next* stray tap adds another round with no second chance.
          run(() => generateRoundAction(sessionId), () => setArmed(false));
        }}
        className={`w-full rounded-xl px-4 py-3 text-sm font-semibold disabled:opacity-50 ${
          armed
            ? "bg-[var(--accent)] text-white"
            : "border border-[var(--border)]"
        }`}
      >
        {pending
          ? t("play.building")
          : armed
            ? t("play.addRoundConfirm", { index: roundsSoFar + 1 })
            : t("play.addRound")}
      </button>
      <ActionError error={error} />
      {needPairs ? <p className="hint text-[var(--danger)]">{t("play.partnersNeedTwo")}</p> : null}

      {armed && !pending ? (
        <>
          <p className="hint text-center">
            {t("play.addRoundHint", { count: roundsSoFar })}
          </p>
          <button
            type="button"
            onClick={() => setArmed(false)}
            className="mt-1 w-full text-xs font-semibold text-[var(--muted)] underline"
          >
            {t("common.nevermind")}
          </button>
        </>
      ) : null}
    </div>
  );
}

/**
 * Rebuild the part of the schedule nobody has played yet.
 *
 * The gap this closes: an eleventh player turns up to a ten-player session
 * whose matchups are already made, and there is no way to get them into the
 * draw short of deleting the night and starting over.
 *
 * Deliberately separate from adding the player. Adding is cheap and reversible;
 * throwing away a schedule people may already be standing on court for is not,
 * so it is the organizer's explicit second act rather than a side effect.
 */
export function RebuildMatchupsButton({
  sessionId,
  attendingCount,
  courtCount,
  playedRounds,
  format,
  pairs = Infinity,
  mixed = false,
  exactMixed = null,
}: {
  sessionId: string;
  attendingCount: number;
  courtCount: number;
  /** Rounds with a score or a void in them. These are never touched. */
  playedRounds: number;
  format: string;
  pairs?: number;
  /** Two or more men and two or more women here; see GenerateRoundButton. */
  mixed?: boolean;
  /** As there. Null once a round has been played: only a whole night can be exact. */
  exactMixed?: ExactOnMixed | null;
}) {
  const t = useT();
  const { run, pending, error } = useServerAction();
  const [armed, setArmed] = useState(false);
  const [wantsExact, setWantsExact] = useState(false);
  const exact = wantsExact && exactMixed !== null;
  const needPairs = format === "fixed" && pairs < 2;

  const plan =
    format === "regular" || format === "gender" || (format === "opponent" && mixed)
      ? planRegularRounds(attendingCount, courtCount)
      : format === "opponent"
        ? planOpponentRounds(attendingCount, courtCount)
        : null;
  const suggested = plan?.rounds ?? planCasualRounds(attendingCount, courtCount);

  const [roundsText, setRoundsText] = useState(String(suggested));
  const rounds = exact ? exactMixed.rounds : Number.parseInt(roundsText, 10);
  const roundsValid = Number.isInteger(rounds) && rounds >= 1 && rounds <= 20;

  if (attendingCount < 4) return null;

  return (
    <div className="mt-3 border-t border-[var(--border)] pt-3">
      {armed ? (
        <div className="mb-2">
          {exactMixed ? (
            <MixedChoice exact={exact} onChange={setWantsExact} info={exactMixed} />
          ) : null}
          <label className="label" htmlFor="rebuildCount">
            {t("play.howManyRounds")}
          </label>
          <input
            id="rebuildCount"
            type="text"
            inputMode="numeric"
            autoComplete="off"
            value={exact ? String(rounds) : roundsText}
            disabled={exact}
            onChange={(e) => setRoundsText(e.target.value.replace(/\D/g, "").slice(0, 2))}
            className="field w-24 disabled:opacity-60"
          />
        </div>
      ) : null}

      <button
        type="button"
        disabled={pending || (armed && !roundsValid) || needPairs}
        onClick={() => {
          if (!armed) {
            setArmed(true);
            return;
          }
          run(() => rebuildMatchupsAction(sessionId, rounds, exact), () => setArmed(false));
        }}
        className={`w-full rounded-xl px-4 py-3 text-sm font-semibold disabled:opacity-50 ${
          armed ? "bg-[var(--accent)] text-white" : "border border-[var(--border)]"
        }`}
      >
        {pending ? t("play.building") : armed ? t("play.rebuildConfirm") : t("play.rebuild")}
      </button>
      <ActionError error={error} />
      {needPairs ? <p className="hint text-[var(--danger)]">{t("play.partnersNeedTwo")}</p> : null}

      {armed && !pending ? (
        <>
          <p className="hint text-center">
            {playedRounds > 0
              ? t.plural("play.rebuildKeeping", playedRounds, { count: playedRounds })
              : t("play.rebuildAll")}
          </p>
          <button
            type="button"
            onClick={() => setArmed(false)}
            className="mt-1 w-full text-xs font-semibold text-[var(--muted)] underline"
          >
            {t("common.nevermind")}
          </button>
        </>
      ) : (
        <p className="hint">{t("play.rebuildHint")}</p>
      )}
    </div>
  );
}

/**
 * How a fixed-partner night finishes: semi-finals, then gold and bronze.
 *
 * Two buttons rather than one, because the finals cannot be drawn until the
 * semi-finals have been played — who is in them is the result.
 */
export function MedalRoundButton({
  sessionId,
  stage,
  ready,
  teamCount,
}: {
  sessionId: string;
  /** What still needs adding: the semi-finals, the finals, or nothing. */
  stage: "semifinal" | "final" | "done";
  /** Every match that must be scored before this stage has been. */
  ready: boolean;
  teamCount: number;
}) {
  const t = useT();
  const { run, pending, error } = useServerAction();
  const [armed, setArmed] = useState(false);

  if (stage === "done" || teamCount < 4) return null;

  const semis = stage === "semifinal";

  return (
    <div className="mt-3 border-t border-[var(--border)] pt-3">
      <button
        type="button"
        disabled={pending || !ready}
        onClick={() => {
          if (!armed) {
            setArmed(true);
            return;
          }
          run(() => (semis ? addMedalRoundAction(sessionId) : addFinalsAction(sessionId)), () => setArmed(false));
        }}
        className={`w-full rounded-xl px-4 py-3 text-sm font-semibold disabled:opacity-40 ${
          armed && ready ? "bg-[var(--accent)] text-white" : "border border-[var(--border)]"
        }`}
      >
        {pending
          ? t("play.building")
          : armed
            ? t(semis ? "play.medalConfirm" : "play.finalsConfirm")
            : t(semis ? "play.medalAuto" : "play.finals")}
      </button>
      <ActionError error={error} />

      {/* Say why it's greyed out. A disabled button with no reason is a dead end. */}
      {!ready ? (
        <p className="hint">{t(semis ? "play.medalLocked" : "play.finalsLocked")}</p>
      ) : armed && !pending ? (
        <>
          <p className="hint text-center">
            {t(semis ? "play.medalAutoHint" : "play.finalsHint")}
          </p>
          <button
            type="button"
            onClick={() => setArmed(false)}
            className="mt-1 w-full text-xs font-semibold text-[var(--muted)] underline"
          >
            {t("common.nevermind")}
          </button>
        </>
      ) : (
        <p className="hint">{t(semis ? "play.medalAutoHint" : "play.finalsHint")}</p>
      )}
    </div>
  );
}

export function DeleteSessionButton({ sessionId }: { sessionId: string }) {
  const t = useT();
  const { run, pending, error } = useServerAction();
  const [armed, setArmed] = useState(false);

  // Two taps rather than a confirm() dialog: this destroys the night's matches
  // and moves everyone's rating back, so it shouldn't be a single stray tap.
  return (
    <div className="mt-3">
      <button
        type="button"
        disabled={pending}
        onClick={() => (armed ? run(() => deleteSessionAction(sessionId)) : setArmed(true))}
        className={`w-full rounded-xl px-4 py-3 text-sm font-medium disabled:opacity-50 ${
          armed
            ? "bg-[var(--danger)] text-white"
            : "border border-[var(--border)] text-[var(--muted)]"
        }`}
      >
        {pending
          ? t("play.deleting")
          : armed
            ? t("play.deleteConfirm")
            : t("play.delete")}
      </button>
      <ActionError error={error} />
      {armed ? (
        <p className="hint text-center">{t("play.deleteHint")}</p>
      ) : null}
    </div>
  );
}

export function DiscardRoundButton({
  sessionId,
  roundId,
}: {
  sessionId: string;
  roundId: string;
}) {
  const t = useT();
  const { run, pending, error } = useServerAction();
  return (
    <span className="flex flex-col items-end">
      <button
        type="button"
        disabled={pending}
        onClick={() => run(() => discardRoundAction(sessionId, roundId))}
        className="text-xs font-semibold text-[var(--muted)] underline disabled:opacity-50"
      >
        {pending ? "…" : t("play.regenerate")}
      </button>
      <ActionError error={error} className="mt-1 text-xs" />
    </span>
  );
}

/**
 * One name on the night, with here/out and — once they're out — a way off the
 * list entirely.
 *
 * The ✕ appears only for someone already marked absent. That is the moment it
 * is useful, and keeping it off the other rows means a destructive control is
 * never sitting under your thumb beside a name you meant to tap. Dropping
 * someone is recoverable in one tap anyway: they reappear under "Add someone
 * who didn't sign up".
 */
export function AttendanceToggle({
  sessionId,
  playerId,
  username,
  attended,
}: {
  sessionId: string;
  playerId: string;
  username: string;
  attended: boolean;
}) {
  const t = useT();
  const { run, pending, error } = useServerAction();
  const busy = pending;

  return (
    <div className="flex flex-col">
    <div className="flex items-stretch gap-1.5">
      <button
        type="button"
        disabled={busy}
        onClick={() => run(() => setAttendanceAction(sessionId, playerId, !attended))}
        className={`flex min-w-0 flex-1 items-center justify-between gap-2 rounded-xl border
          px-3 py-2.5 text-left text-sm transition disabled:opacity-50 ${
            attended
              ? "border-[var(--accent)] bg-[var(--accent)]/10 font-medium"
              : "border-[var(--border)] text-[var(--muted)] line-through"
          }`}
      >
        <span className="truncate">{username}</span>
        <span className="shrink-0 text-xs">{attended ? t("play.here") : t("play.out")}</span>
      </button>

      {attended ? null : (
        <button
          type="button"
          disabled={busy}
          onClick={() => run(() => removePlayerAction(sessionId, playerId))}
          aria-label={t("play.dropLabel", { name: username })}
          className="shrink-0 rounded-xl border border-[var(--border)] px-3 text-sm
            text-[var(--muted)] transition active:bg-[var(--surface-2)] disabled:opacity-50"
        >
          ✕
        </button>
      )}
    </div>
    <ActionError error={error} className="mt-1 text-xs" />
    </div>
  );
}

export function AddPlayers({
  sessionId,
  candidates,
}: {
  sessionId: string;
  candidates: { id: string; username: string }[];
}) {
  const t = useT();
  const { run, pending, error } = useServerAction();
  const [query, setQuery] = useState("");
  if (candidates.length === 0) return null;

  // Same as Edit's Add players: an add clears the search for the next name.
  const add = (playerId: string) => {
    setQuery("");
    run(() => addPlayerAction(sessionId, playerId));
  };
  const shown = matchPlayers(candidates, query);

  return (
    <details className="mt-4">
      <summary className="cursor-pointer text-sm font-semibold text-[var(--accent)]">
        {t("play.addSomeone", { count: candidates.length })}
      </summary>
      <div className="mt-3">
        <PlayerSearch
          value={query}
          onChange={setQuery}
          onPickOnly={() => {
            if (shown.length === 1 && !pending) add(shown[0].id);
          }}
        />
      </div>
      {shown.length === 0 ? (
        <p className="hint">{t("search.none", { query: query.trim() })}</p>
      ) : null}
      <ActionError error={error} />
      <div className="mt-2 grid grid-cols-2 gap-2">
        {shown.map((c) => (
          <button
            key={c.id}
            type="button"
            disabled={pending}
            onClick={() => add(c.id)}
            className="truncate rounded-xl border border-[var(--border)] px-3 py-2.5 text-left
              text-sm disabled:opacity-50"
          >
            + {c.username}
          </button>
        ))}
      </div>
    </details>
  );
}

/**
 * The line between setup and play.
 *
 * Before it, details can be edited and no matches exist. After it, the session
 * shows as Playing and its details are locked, so the schedule can't end up
 * describing courts or a format that have since changed underneath it.
 */
export function StartSessionButton({
  sessionId,
  attendingCount,
}: {
  sessionId: string;
  attendingCount: number;
}) {
  const t = useT();
  const { run, pending, error } = useServerAction();
  const tooFew = attendingCount < 4;

  return (
    <div className="mt-4">
      <button
        type="button"
        disabled={pending || tooFew}
        onClick={() => run(() => startSessionAction(sessionId))}
        className="btn-primary disabled:opacity-40"
      >
        {pending ? t("play.starting") : t("play.start")}
      </button>
      <ActionError error={error} />
      <p className="hint">
        {tooFew ? t("play.tooFewToStart") : t("play.startHint")}
      </p>
    </div>
  );
}

/**
 * Back to setup.
 *
 * Before a draw it is one tap. With a draw it asks first, because it deletes
 * every match — none played, but the draw is gone. Once any game has a result
 * it does nothing but say how to get there: clear those scores with 0–0 first.
 * The server enforces the same rule; this only explains it.
 */
export function ReopenSessionButton({
  sessionId,
  drawn = 0,
  scored = 0,
}: {
  sessionId: string;
  /** Matches that would be deleted. */
  drawn?: number;
  /** Matches with a score or a void. Any at all blocks going back. */
  scored?: number;
}) {
  const t = useT();
  const { run, pending, error } = useServerAction();
  const [armed, setArmed] = useState(false);

  const go = () => run(() => reopenSessionAction(sessionId), () => setArmed(false));

  return (
    <div className="mt-3">
      <button
        type="button"
        disabled={pending}
        onClick={() => {
          if (scored > 0 || drawn === 0) {
            if (scored > 0) setArmed((a) => !a);
            else go();
            return;
          }
          if (armed) go();
          else setArmed(true);
        }}
        className={
          armed && scored === 0
            ? "w-full rounded-xl bg-[var(--accent)] px-4 py-3 text-sm font-semibold text-white disabled:opacity-50"
            : "btn-ghost text-sm text-[var(--muted)]"
        }
      >
        {pending
          ? "…"
          : armed && scored === 0
            ? t("play.backToSetupConfirm")
            : t("play.backToSetup")}
      </button>
      {armed && !pending ? (
        <>
          <p className="hint text-center">
            {scored > 0
              ? t.plural("play.backToSetupScored", scored, { count: scored })
              : t.plural("play.backToSetupKeeps", drawn, { count: drawn })}
          </p>
          <button
            type="button"
            onClick={() => setArmed(false)}
            className="mt-1 w-full text-xs font-semibold text-[var(--muted)] underline"
          >
            {scored > 0 ? t("play.backToSetupGotIt") : t("common.nevermind")}
          </button>
        </>
      ) : null}
      <ActionError error={error} />
    </div>
  );
}

/**
 * Ending is the last thing that happens, and it can't be undone from the UI —
 * so it asks, and it says what's about to be lost. Unscored matches are the
 * thing people actually forget: a court finishes, nobody taps the score in, and
 * ending the session strands the result.
 */
export function EndSessionButton({
  sessionId,
  unscored,
  className = "mt-8",
}: {
  sessionId: string;
  unscored: number;
  className?: string;
}) {
  const t = useT();
  const { run, pending, error } = useServerAction();
  const [armed, setArmed] = useState(false);

  if (!armed) {
    return (
      <button
        type="button"
        onClick={() => setArmed(true)}
        className={`btn-accent ${className}`}
      >
        {t("play.end")}
      </button>
    );
  }

  return (
    <div className={`card ${className}`}>
      <p className="font-semibold">{t("play.endTitle")}</p>
      {unscored > 0 ? (
        <p className="mt-1 text-sm font-medium text-[var(--danger)]">
          {t.plural("play.endUnscoredWarn", unscored, { count: unscored })}
        </p>
      ) : (
        <p className="hint">{t("play.endAllScored")}</p>
      )}
      <p className="hint">{t("play.endFinal")}</p>

      <div className="mt-3 flex gap-2">
        <button
          type="button"
          disabled={pending}
          onClick={() => setArmed(false)}
          className="btn-ghost flex-1"
        >
          {t("common.cancel")}
        </button>
        <button
          type="button"
          disabled={pending}
          onClick={() => run(() => endSessionAction(sessionId))}
          className="flex-1 rounded-full bg-[var(--danger)] px-4 py-3 text-base font-semibold
            text-white disabled:opacity-50"
        >
          {pending ? t("play.ending") : t("play.endConfirm")}
        </button>
      </div>
      <ActionError error={error} />
    </div>
  );
}

export interface PairablePlayer {
  playerId: string;
  username: string;
  partnerId: string | null;
}

/**
 * Choose who partners whom, before the session starts.
 *
 * A fixed-partner night is defined by its pairs, and until now there was no way
 * to say what they were — the format only nudged the generator to repeat
 * whatever pairs it happened to invent. Tap one player then another to pair
 * them; tap a pair to split it.
 *
 * Deliberately a two-tap flow rather than drag-and-drop: this is used courtside
 * on a phone, one-handed, often while someone is talking to you.
 */
export function PartnerPicker({
  sessionId,
  players,
  locked,
}: {
  sessionId: string;
  players: PairablePlayer[];
  locked: boolean;
}) {
  const t = useT();
  const { run, pending, error } = useServerAction();
  const [holding, setHolding] = useState<string | null>(null);

  const nameOf = new Map(players.map((p) => [p.playerId, p.username]));

  // Each pair once, plus everyone still on their own.
  const pairs = players.filter(
    (p) => p.partnerId && p.playerId < p.partnerId && nameOf.has(p.partnerId),
  );
  const single = players.filter((p) => !p.partnerId || !nameOf.has(p.partnerId));

  const tap = (id: string) => {
    if (locked || pending) return;
    if (holding === null) {
      setHolding(id);
      return;
    }
    if (holding === id) {
      setHolding(null);
      return;
    }
    const first = holding;
    setHolding(null);
    run(() => setPartnerAction(sessionId, first, id));
  };

  return (
    <section className="card mt-3">
      <h2 className="text-sm font-medium text-[var(--muted)]">{t("play.partnersTitle")}</h2>
      <p className="hint">{locked ? t("play.partnersLocked") : t("play.partnersHint")}</p>

      {pairs.length > 0 ? (
        <ul className="mt-3 flex flex-col gap-2">
          {pairs.map((p) => (
            <li key={p.playerId}>
              <button
                type="button"
                disabled={locked || pending}
                onClick={() => run(() => setPartnerAction(sessionId, p.playerId, null))}
                aria-label={t("play.unpair", {
                  a: p.username,
                  b: nameOf.get(p.partnerId!) ?? "",
                })}
                className="flex w-full items-center gap-2 rounded-xl border border-[var(--accent)]
                  bg-[var(--accent)]/10 px-3 py-2.5 text-sm font-medium disabled:opacity-50"
              >
                <span className="min-w-0 flex-1 truncate text-left">
                  {p.username} &amp; {nameOf.get(p.partnerId!)}
                </span>
                {locked ? null : <span className="shrink-0 text-[var(--muted)]">✕</span>}
              </button>
            </li>
          ))}
        </ul>
      ) : null}

      {single.length > 0 && !locked ? (
        <div className="mt-3 grid grid-cols-2 gap-2">
          {single.map((p) => (
            <button
              key={p.playerId}
              type="button"
              disabled={pending}
              onClick={() => tap(p.playerId)}
              aria-pressed={holding === p.playerId}
              className={`truncate rounded-xl border px-3 py-2.5 text-sm transition
                disabled:opacity-50 ${
                  holding === p.playerId
                    ? "border-[var(--accent)] bg-[var(--accent-soft)] font-semibold text-[var(--accent)]"
                    : "border-[var(--border)]"
                }`}
            >
              {p.username}
            </button>
          ))}
        </div>
      ) : null}

      <ActionError error={error} />
      <p className="hint">
        {t.plural("play.partnersReady", pairs.length, { count: pairs.length })}
        {single.length > 0 ? ` · ${t("play.partnersUnpaired", { count: single.length })}` : ""}
      </p>
      {pairs.length < 2 && !locked ? (
        <p className="hint text-[var(--accent)]">{t("play.partnersNeedTwo")}</p>
      ) : null}
    </section>
  );
}
