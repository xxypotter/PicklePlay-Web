"use client";

import { useMemo, useState, useSyncExternalStore } from "react";
import Avatar from "@/components/Avatar";
import { useT } from "@/lib/i18n/client";
import type { T } from "@/lib/i18n/translate";
import type { CurrentRound, RoundPlayer } from "@/lib/sessions/queries";
import MatchCard from "./MatchCard";
import PairLabel from "./PairLabel";
import { hideScoredEntry, isHideScored } from "@/lib/sessions/hide-scored";
import { filterSchedule } from "@/lib/sessions/schedule-filter";

/**
 * The matchups screen, and the only place scores are entered.
 *
 * Rounds don't get played in the order they were generated — courts free up out
 * of sequence — so there's no "your next match" to pin. You find the match you
 * played and put the score in. Matches you were in open with steppers; the rest
 * are read-only, which also makes your own stand out in a long list.
 *
 * Both permissions are passed in rather than inferred from "is this mine",
 * because being in a match stops being enough once the session closes — a
 * finished night is a record, and only its organizer may still amend it.
 *
 * A client component so the filter can be instant. Everything it needs is
 * already resolved server-side into plain strings by `getAllRounds`, so this
 * costs a serialized payload rather than a round trip.
 */
export default function Schedule({
  rounds,
  meId,
  canScoreAny = false,
  canScoreMine = false,
  canVoid = false,
  canClear = false,
  hideCookie,
  hideSaved,
  teamNames = null,
}: {
  rounds: CurrentRound[];
  meId?: string;
  /** May score a match you weren't in — an admin on the night, or the organizer. */
  canScoreAny?: boolean;
  /** May score a match you played in. False once the session is closed. */
  canScoreMine?: boolean;
  /** Super admin only — voiding removes a game from four people's records. */
  canVoid?: boolean;
  /** The organizer, who may clear a score by entering 0–0. */
  canClear?: boolean;
  /** Where this player's "Hide scored matches" is kept; null once the session has finished. */
  hideCookie: string | null;
  /** What the server read there. */
  hideSaved: boolean;
  /** Team vs team: what the two teams are called. The first is always on the left. */
  teamNames?: readonly [string, string] | null;
}) {
  const t = useT();
  const [picked, setPicked] = useState<string[]>([]);
  const [hideScored, setHideScored] = useHideScored(hideCookie, hideSaved);

  // You come first: with forty players, your own face was far along the strip.
  const everyone = useMemo(
    () => rosterOf(rounds).sort((a, b) => Number(b.id === meId) - Number(a.id === meId)),
    [rounds, meId],
  );

  /*
   * Show the games that involve *all* the picked players.
   *
   * Intersection rather than union, because the question people actually ask is
   * "when am I on court with you" — a union would just add your games to mine
   * and answer nothing. With one player picked the two are the same thing, so
   * the simple case still reads as "show me my games".
   */
  const shown = useMemo(() => filterSchedule(rounds,picked,hideScored), [rounds,picked,hideScored]);

  const matchCount = shown.reduce((n, r) => n + r.matches.length, 0);

  const toggle = (id: string) =>
    setPicked((prev) => (prev.includes(id) ? prev.filter((p) => p !== id) : [...prev, id]));

  if (rounds.length === 0) {
    return (
      <div className="card py-12 text-center">
        <p className="text-[var(--muted)]">{t("schedule.empty")}</p>
        <p className="hint">{t("schedule.emptyHint")}</p>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-5">
      <section className="card-tight px-3 py-3">
        {/* Horizontal strip: a nine-player roster doesn't fit on a phone. */}
        <div className="-mx-1 flex gap-1 overflow-x-auto px-1 pb-1">
          {everyone.map((p) => {
            const on = picked.includes(p.id);
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => toggle(p.id)}
                aria-pressed={on}
                className={`flex w-14 shrink-0 flex-col items-center gap-1 rounded-lg py-1.5
                  transition ${on ? "bg-[var(--accent-soft)]" : "active:opacity-60"}`}
              >
                <span
                  className={
                    on ? "rounded-full ring-2 ring-[var(--accent)] ring-offset-1" : undefined
                  }
                >
                  <Avatar username={p.username} avatar={p.avatar} size={34} />
                </span>
                {/* Your own chip shows your name in bold rather than "You" (v2.3). */}
                <span
                  className={`w-full truncate px-0.5 text-center text-[10px] ${
                    on
                      ? "font-semibold text-[var(--accent)]"
                      : p.id === meId
                        ? "font-bold"
                        : "text-[var(--muted)]"
                  }`}
                >
                  {p.username}
                </span>
              </button>
            );
          })}
        </div>

        <div className="mt-1 flex items-baseline justify-between gap-2 px-1">
          <p className="hint">
            {picked.length === 0
              ? t("schedule.filterHint")
              : summary(t, picked, shown, matchCount)}
          </p>
          {picked.length > 0 ? (
            <button
              type="button"
              onClick={() => setPicked([])}
              className="shrink-0 text-xs font-semibold text-[var(--accent)]"
            >
              {t("schedule.filterClear")}
            </button>
          ) : null}
        </div>
        <label className="mt-3 flex cursor-pointer items-center gap-2 border-t border-[var(--border)] px-1 pt-3 text-sm">
          <input type="checkbox" checked={hideScored} onChange={e=>setHideScored(e.target.checked)} className="h-4 w-4 accent-[var(--accent)]" />
          {t("schedule.hideScored")}
        </label>
      </section>

      {matchCount === 0 ? (
        <p className="card py-10 text-center text-sm text-[var(--muted)]">
          {t(hideScored?"schedule.noUnscored":"schedule.filterNone")}
        </p>
      ) : null}

      {shown.map((round) => (
        <section key={round.id}>
          <p className="round-chip w-fit">
            {/*
              Courts in use this round, which is one per match — not the
              session's court count. A round can hold fewer matches than the
              venue has courts, and saying "2 courts" over a single game is
              simply untrue.

              A bracket round is named instead of numbered: "Round 9 · 2 courts"
              says nothing about the fact that the night is being decided.
            */}
            {round.stage === "robin"
              ? t.plural("schedule.round", round.matches.filter((m) => !m.waiting).length, {
                  index: round.index,
                  count: round.matches.filter((m) => !m.waiting).length,
                })
              : round.title ?? t(`schedule.stage.${round.stage}`)}
          </p>

          <div className="mt-3 flex flex-col gap-2.5">
            {round.matches.map((m) => {
              const mine = [...m.teamA, ...m.teamB].some((p) => p.id === meId);

              // A voided match is never a score form; it is a note about a
              // game that was removed, and only the owner can put it back.
              if (m.voided) {
                return <MatchCard key={m.id} match={m} meId={meId} canVoid={canVoid} />;
              }

              if (canScoreAny || (mine && canScoreMine)) {
                return (
                  <MatchCard key={m.id} match={m} meId={meId} canVoid={canVoid} canClear={canClear} highlight={mine} teamNames={teamNames} />
                );
              }

              const aWon = m.completed && (m.scoreA ?? 0) > (m.scoreB ?? 0);
              return (
                /*
                  Mark your own games here too, not only while they're editable.
                  The highlight used to come with the score box, so it vanished
                  the moment a session closed — which is exactly when people come
                  back to look, and a finished night can be fifteen cards long.
                */
                <div
                  key={m.id}
                  className={`card flex items-center gap-3 ${
                    mine ? "border-2 border-[var(--accent)]" : ""
                  }`}
                >
                  <div className="grid min-w-0 flex-1 grid-cols-[1fr_auto_1fr] items-center gap-2">
                    <Team name={teamNames?.[0]} pair={m.pairs?.[0]} players={m.teamA} meId={meId} picked={picked} />
                    <span className="text-xs text-[var(--muted)]">{t("schedule.vs")}</span>
                    <Team name={teamNames?.[1]} pair={m.pairs?.[1]} players={m.teamB} meId={meId} picked={picked} align="right" />
                  </div>

                  <div className="shrink-0 border-l border-[var(--border)] pl-3 text-right">
                    <p className="text-[11px] text-[var(--muted)]">{m.courtLabel}</p>
                    {m.completed ? (
                      <p className="font-mono text-base tabular-nums">
                        <span className={aWon ? "font-bold text-[var(--accent)]" : ""}>
                          {m.scoreA}
                        </span>
                        <span className="text-[var(--muted)]"> : </span>
                        <span className={!aWon ? "font-bold text-[var(--accent)]" : ""}>
                          {m.scoreB}
                        </span>
                      </p>
                    ) : (
                      <p className="text-sm text-[var(--muted)]">—</p>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
}

/** Nothing to listen for: only the checkbox on this page changes the cookie. */
const subscribe = () => () => {};

/**
 * The "Hide scored matches" box, which stays the way you left it for the rest of
 * the session (lib/sessions/hide-scored.ts).
 *
 * `saved` is what the server read, and only serves the first paint. After that
 * the browser's own cookie counts, because the browser's Back button shows the
 * page as the server sent it earlier, before the box was checked.
 */
function useHideScored(cookie: string | null, saved: boolean) {
  const kept = useSyncExternalStore(
    subscribe,
    () => cookie !== null && isHideScored(document.cookie, cookie),
    () => saved,
  );

  // What was tapped on this page. Noted with the cookie it belongs to, so that
  // it ends with the session: when the night is over, every score shows.
  const [tapped, setTapped] = useState<{ cookie: string | null; on: boolean }>();

  const set = (on: boolean) => {
    setTapped({ cookie, on });
    if (cookie !== null) document.cookie = hideScoredEntry(cookie, on);
  };

  return [tapped?.cookie === cookie ? tapped.on : kept, set] as const;
}

/** Everyone who appears anywhere in the schedule, in first-appearance order. */
function rosterOf(rounds: CurrentRound[]): RoundPlayer[] {
  const seen = new Map<string, RoundPlayer>();
  for (const round of rounds) {
    for (const m of round.matches) {
      for (const p of [...m.teamA, ...m.teamB]) if (!seen.has(p.id)) seen.set(p.id, p);
    }
  }
  return [...seen.values()];
}

/**
 * What the filter found.
 *
 * For exactly two players the useful split is partners versus opponents — "four
 * games together" and "four against each other" are different answers to the
 * question people are asking when they tap two faces.
 */
function summary(t: T, picked: string[], shown: CurrentRound[], total: number): string {
  const count = t.plural("schedule.filterCount", total, { count: total });
  if (picked.length !== 2) return count;

  let together = 0;
  for (const round of shown) {
    for (const m of round.matches) {
      const sameSide =
        picked.every((id) => m.teamA.some((p) => p.id === id)) ||
        picked.every((id) => m.teamB.some((p) => p.id === id));
      if (sameSide) together++;
    }
  }
  return `${count} · ${t("schedule.filterTogether", { together, against: total - together })}`;
}

/**
 * Avatars sit next to the names so you can spot your court at a glance rather
 * than reading four usernames. The right-hand team mirrors so both avatars hug
 * the centre "vs" and the names stay on the outside.
 */
function Team({
  name,
  pair,
  players,
  meId,
  picked,
  align = "left",
}: {
  name?: string;
  pair?: string;
  players: RoundPlayer[];
  meId?: string;
  picked: string[];
  align?: "left" | "right";
}) {
  const mirrored = align === "right";
  return (
    <div className="flex min-w-0 flex-col gap-1">
      {name ? (
        <PairLabel
          team={name}
          pair={pair}
          className={`text-xs text-[var(--muted)] ${mirrored ? "justify-end" : ""}`}
        />
      ) : null}
      {players.map((p) => (
        <div
          key={p.id}
          className={`flex min-w-0 items-center gap-1.5 ${mirrored ? "flex-row-reverse" : ""}`}
        >
          <Avatar username={p.username} avatar={p.avatar} size={20} />
          <span
            className={`truncate text-sm ${
              p.id === meId
                ? "font-bold text-[var(--accent)]"
                : picked.includes(p.id)
                  ? "font-semibold"
                  : ""
            }`}
          >
            {/* Your own name is marked by colour alone (v2.3), not "You (name)". */}
            {p.username}
          </span>
        </div>
      ))}
    </div>
  );
}
