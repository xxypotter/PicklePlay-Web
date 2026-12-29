"use client";

import { useRouter } from "next/navigation";
import { useEffect, useOptimistic, useRef, useState } from "react";
import PlayerSearch from "@/components/PlayerSearch";
import { ActionError, useServerAction } from "@/components/useServerAction";
import { useT } from "@/lib/i18n/client";
import { GROUPS, pairName } from "@/lib/matchmaking/pair-games";
import { matchPlayers } from "@/lib/players/search";
import { removePlayerAction, setSeatAction } from "@/lib/sessions/actions";
import {
  isWhole,
  pairPlaces,
  SIDES,
  withoutPair,
  type Seat,
  type SeatRow,
} from "@/lib/sessions/lineup";
import PairLabel from "../PairLabel";

interface Person {
  playerId: string;
  username: string;
}
export type SetupPlayer = Person & SeatRow;

/** Enough to find a name by; one more letter narrows it down. */
const MAX_FOUND = 12;

const NO_SEAT = { side: null, groupNo: null, seatNo: null };

const same = (a: Seat | null, b: Seat) =>
  a !== null && a.side === b.side && a.group === b.group && a.seat === b.seat;

const seatOf = ({ side, groupNo, seatNo }: SeatRow): Seat | null =>
  side && groupNo && seatNo ? { side, group: groupNo, seat: seatNo } : null;

/** Everyone, after somebody (or nobody) has taken a seat. The two swap if both had one. */
function seated(people: SetupPlayer[], { seat, player }: { seat: Seat; player: Person | null }) {
  const before = people.find((p) => p.playerId === player?.playerId);
  const { side, groupNo, seatNo } = before ?? NO_SEAT;
  const others = people
    .filter((p) => p !== before)
    .map((p) => (same(seatOf(p), seat) ? { ...p, side, groupNo, seatNo } : p));
  return player
    ? [...others, { ...player, side: seat.side, groupNo: seat.group, seatNo: seat.seat }]
    : others;
}

/**
 * Team vs team with fixed pairs: who plays with whom, the two teams side by side.
 *
 * Tap a spot and pick a name; the next open spot of that team is up at once, so a
 * team's list goes in without looking for the next box. Picking somebody who
 * hasn't signed up signs them up, and picking somebody who has a spot swaps the
 * two. Once there are games they follow by themselves, so this stays the one place
 * to put in a substitute, bring in a late pair, or put right a mix-up.
 */
export default function PairSetup({
  sessionId,
  names,
  groupPairs,
  people,
  others,
  drawn,
}: {
  sessionId: string;
  names: readonly [string, string];
  groupPairs: number[];
  /** Everyone signed up, with the seat they have, if any. */
  people: SetupPlayer[];
  /** Every other active player. */
  others: Person[];
  /** There are games already. */
  drawn: boolean;
}) {
  const t = useT();
  const router = useRouter();
  const { run, error, clearError } = useServerAction();
  const removal = useServerAction();
  const [shown, seatPlayer] = useOptimistic(people, seated);
  const [spot, setSpot] = useState<Seat | null>(null);
  const [query, setQuery] = useState("");

  const places = pairPlaces(groupPairs, shown);
  const free = withoutPair(groupPairs, shown);
  const seats = SIDES.flatMap((side) =>
    places
      .filter((p) => p.side === side)
      .flatMap(({ group, pair, players }) =>
        players.map((player, i) => ({ seat: { side, group, seat: 2 * pair - 1 + i }, player })),
      ),
  );
  const inSeat = (seat: Seat) => seats.find((s) => same(s.seat, seat))?.player ?? null;
  const pairOf = (seat: Seat) => pairName(seat.group, Math.ceil(seat.seat / 2));
  const placeName = (seat: Seat) => `${names[seat.side - 1]} ${pairOf(seat)}`;

  const open = (seat: Seat) => {
    clearError();
    setQuery("");
    setSpot(same(spot, seat) ? null : seat);
  };

  const pick = (player: Person | null) => {
    if (!spot) return;
    const was = inSeat(spot);
    const at = seats.findIndex((s) => same(s.seat, spot));
    const next = seats.slice(at + 1).find((s) => s.seat.side === spot.side && !s.player);
    setQuery("");
    setSpot(player && !was ? (next?.seat ?? null) : null);
    run(async () => {
      seatPlayer({ seat: spot, player });
      try {
        await setSeatAction(sessionId, spot, player?.playerId ?? null, was?.playerId ?? null);
      } catch (e) {
        // Back to the spot it was for, with whoever is in it now.
        setQuery("");
        setSpot(spot);
        router.refresh();
        throw e;
      }
    });
  };

  // Always the same place on the screen, under its pair and clear of the bars and the keyboard.
  const picker = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (spot) picker.current?.scrollIntoView({ block: "start", behavior: "smooth" });
  }, [spot]);

  /*
   * One line for each group's heading and each pair. The picker opens under the
   * line it is for by its flex order alone: the box stays the same element, and
   * tapping a name doesn't take the cursor out of it, so a phone keeps the
   * keyboard up from one name to the next.
   */
  const lines = groupPairs.flatMap((size, g) =>
    Array.from({ length: size + 1 }, (_, pair) => ({ group: g + 1, pair })),
  );
  const lineOf = (seat: Seat) =>
    lines.findIndex((l) => l.group === seat.group && l.pair === Math.ceil(seat.seat / 2));

  const was = spot && inSeat(spot);
  const everyone = [...shown, ...others.map((p) => ({ ...p, ...NO_SEAT }))];
  const found = (query ? matchPlayers(everyone, query) : free)
    .filter((p) => p.playerId !== was?.playerId)
    .slice(0, MAX_FOUND);

  return (
    <details className="card" open={!drawn}>
      <summary className="cursor-pointer text-sm font-medium text-[var(--muted)]">
        {t(drawn ? "pairs.titleDrawn" : "pairs.title")} ·{" "}
        {t("pairs.ready", { count: places.filter(isWhole).length, total: places.length })}
      </summary>
      <p className="hint">{t(drawn ? "pairs.hintDrawn" : "pairs.hint")}</p>

      <div className="mt-2 flex flex-col">
        {lines.map(({ group, pair }, i) =>
          pair === 0 ? (
            <div
              key={`${group}`}
              style={{ order: 2 * i }}
              className="mt-3 grid grid-cols-[2rem_1fr_1fr] items-baseline gap-2 text-sm font-semibold"
            >
              <span className="col-span-3 text-xs font-medium text-[var(--muted)]">
                {t("pairs.group", { name: GROUPS[group - 1] })}
              </span>
              <span />
              {SIDES.map((side) => (
                <span key={side} className="truncate">{names[side - 1]}</span>
              ))}
            </div>
          ) : (
            <div
              key={`${group}:${pair}`}
              style={{ order: 2 * i }}
              className="grid grid-cols-[2rem_1fr_1fr] items-center gap-2 border-b border-[var(--border)] py-2"
            >
              <span className="text-sm font-bold">{pairName(group, pair)}</span>
              {SIDES.map((side) => (
                <div key={side} className="flex min-w-0 flex-col gap-1.5">
                  {[2 * pair - 1, 2 * pair].map((n) => {
                    const seat = { side, group, seat: n };
                    const player = inSeat(seat);
                    const on = same(spot, seat);
                    return (
                      <button
                        key={n}
                        type="button"
                        onClick={() => open(seat)}
                        aria-expanded={on}
                        aria-label={`${placeName(seat)}: ${player?.username ?? t("pairs.open")}`}
                        className={`w-full truncate rounded-xl border px-3 py-2.5 text-left text-sm ${
                          on ? "border-[var(--accent)] bg-[var(--accent-soft)]" : "border-[var(--border)]"
                        } ${player ? "font-medium" : "border-dashed text-[var(--muted)]"}`}
                      >
                        {player?.username ?? t("pairs.open")}
                      </button>
                    );
                  })}
                </div>
              ))}
            </div>
          ),
        )}

        {spot ? (
          <div
            ref={picker}
            style={{ order: 2 * lineOf(spot) + 1 }}
            className="scroll-mt-44 border-b border-[var(--border)] py-3"
          >
            <div className="flex items-baseline justify-between gap-3">
              <p className="min-w-0 truncate text-sm font-semibold text-[var(--accent)]">
                {was ? t("pairs.replace", { name: was.username }) : placeName(spot)}
              </p>
              <button
                type="button"
                onClick={() => open(spot)}
                className="shrink-0 py-2 text-xs font-semibold text-[var(--muted)] underline"
              >
                {t("common.nevermind")}
              </button>
            </div>
            <PlayerSearch
              value={query}
              onChange={setQuery}
              onPickOnly={() => {
                if (found.length === 1) pick(found[0]);
              }}
            />
            {found.length > 0 ? (
              <div className="mt-2 grid grid-cols-2 gap-2">
                {found.map((p) => {
                  const seat = seatOf(p);
                  return (
                    <button
                      key={p.playerId}
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => pick(p)}
                      className="flex items-center justify-between gap-2 rounded-xl border
                        border-[var(--border)] px-3 py-2.5 text-left text-sm"
                    >
                      <span className="min-w-0 truncate">{p.username}</span>
                      {seat ? (
                        <PairLabel
                          team={names[seat.side - 1]}
                          pair={pairOf(seat)}
                          className="max-w-1/2 shrink-0 text-xs text-[var(--muted)]"
                        />
                      ) : null}
                    </button>
                  );
                })}
              </div>
            ) : null}
            <p className="hint">
              {!query
                ? t("pairs.typeName")
                : found.length === 0
                  ? `${t("search.none", { query: query.trim() })} ${t("pairs.noAccount")}`
                  : was && found.some(seatOf)
                    ? t("pairs.swap")
                    : null}
            </p>
            {was ? (
              <>
                <button
                  type="button"
                  onClick={() => pick(null)}
                  className="py-2 text-xs font-semibold text-[var(--muted)] underline"
                >
                  {t("pairs.leaveOpen")}
                </button>
                {drawn ? <p className="text-sm text-[var(--muted)]">{t("pairs.leaveOpenHint")}</p> : null}
              </>
            ) : null}
            <ActionError error={error} />
          </div>
        ) : null}
      </div>

      {free.length > 0 ? (
        <div className="mt-4">
          <p className="text-sm font-semibold">{t("pairs.none", { count: free.length })}</p>
          <ul className="mt-2 grid grid-cols-2 gap-2">
            {free.map((p) => (
              <li
                key={p.playerId}
                className="flex items-center justify-between rounded-xl border border-[var(--border)] pl-3 text-sm"
              >
                <span className="min-w-0 truncate">{p.username}</span>
                <button
                  type="button"
                  disabled={removal.pending}
                  onClick={() => removal.run(() => removePlayerAction(sessionId, p.playerId))}
                  aria-label={`${t("play.removeFromSession")}: ${p.username}`}
                  className="shrink-0 px-3 py-2.5 text-[var(--muted)] disabled:opacity-50"
                >
                  ✕
                </button>
              </li>
            ))}
          </ul>
          <ActionError error={removal.error} />
        </div>
      ) : null}
    </details>
  );
}
