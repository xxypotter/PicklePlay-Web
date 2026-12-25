"use client";

import { startTransition, useActionState, useState } from "react";
import { ActionError, useServerAction } from "@/components/useServerAction";
import { canResetPin } from "@/lib/auth/policy";
import type { RecomputeSummary } from "@/lib/rating/service";
import type { FormState, Role } from "@/lib/auth/types";
import type { DictKey } from "@/lib/i18n/dictionaries/en";
import { useT } from "@/lib/i18n/client";
import {
  adjustRatingAction,
  deletePlayerAction,
  recomputeAction,
  resetPinAction,
  setRoleAction,
} from "./actions";

/** Where the sign-in trouble card sends an admin: this player's Reset PIN form. */
export const resetPinRowId = (playerId: string) => `reset-pin-${playerId}`;

export interface RosterEntry {
  id: string;
  username: string;
  role: Role;
  rating: number | null;
  reliability: number | null;
  provisional: boolean | null;
  selfDeclared: boolean | null;
  localMatches: number | null;
  /** Every scored game played here, rated or casual. */
  played: number;
}

export default function RosterCard({
  roster,
  canManageRoles,
  canRecompute,
  canDelete,
  meRole,
  meId,
}: {
  roster: RosterEntry[];
  canManageRoles: boolean;
  /** Removing an account outright is the owner's call, like recompute. */
  canDelete: boolean;
  /** Rebuilding every rating at once is the owner's call. */
  canRecompute: boolean;
  meRole: Role;
  meId: string;
}) {
  const t = useT();
  /*
   * Mirrors canAdjustRating. An admin may correct a player, and themselves —
   * not a peer, and not the owner. Hiding it is a courtesy; adjustRatingAction
   * is what actually refuses.
   */
  const canAdjust = (p: RosterEntry) =>
    meRole === "superadmin" || p.id === meId || p.role === "player";
  const [roleState, roleAction, rolePending] = useActionState(setRoleAction, {} as FormState);
  const [adjustState, adjustAction, adjustPending] = useActionState(
    adjustRatingAction,
    {} as FormState,
  );
  const [delState, delAction, delPending] = useActionState(deletePlayerAction, {} as FormState);
  /* Which row is armed. One at a time, so arming a second disarms the first. */
  const [armedDelete, setArmedDelete] = useState<string | null>(null);
  const { run: runRecompute, pending: recomputing, error: recomputeError } = useServerAction();
  const [recomputed, setRecomputed] = useState<RecomputeSummary | null>(null);

  return (
    <section className="card mt-5">
      <div className="flex items-baseline justify-between">
        <h2 className="text-sm font-medium text-[var(--muted)]">
          {t("admin.players", { count: roster.length })}
        </h2>
        {canRecompute ? (
          <button
            type="button"
            onClick={() => runRecompute(async () => setRecomputed(await recomputeAction()))}
            disabled={recomputing}
            className="text-xs font-semibold text-[var(--accent)] underline disabled:opacity-50"
          >
            {recomputing ? t("admin.recomputing") : t("admin.recompute")}
          </button>
        ) : null}
      </div>

      {/*
        Both halves belong to whoever has the button. Explaining a control that
        isn't there just raises a question the reader can't act on.

        The explanation earns its place for the person who does have it: the
        recompute finishes in well under a second and the numbers usually don't
        move, so without a word it looks like it did nothing.
      */}
      {/*
        Deleting reports back here rather than in the row, because a refusal
        explains itself in a sentence ("has played 18 matches") and the row is
        already dense. A success needs saying at all: the player simply
        vanishes from the list, which on its own is indistinguishable from a
        mis-tap.
      */}
      {delState.error ? (
        <p role="alert" className="mt-2 rounded-lg bg-[var(--danger)]/10 px-3 py-2 text-xs
          font-medium text-[var(--danger)]">
          {delState.error}
        </p>
      ) : delState.ok ? (
        <p className="mt-2 rounded-lg bg-[var(--accent-soft)] px-3 py-2 text-xs">
          {delState.ok}
        </p>
      ) : null}

      <ActionError error={recomputeError} />
      {canRecompute ? (
        recomputed ? (
          <p className="mt-2 rounded-lg bg-[var(--accent-soft)] px-3 py-2 text-xs">
            {t("admin.recomputeDone", {
              players: recomputed.players,
              matches: recomputed.matches,
              seeds: recomputed.seeds,
            })}
          </p>
        ) : (
          <p className="mt-2 text-xs text-[var(--muted)]">{t("admin.recomputeHint")}</p>
        )
      ) : null}

      {roleState.error || adjustState.error ? (
        <p role="alert" className="mt-3 text-sm font-medium text-[var(--danger)]">
          {roleState.error ?? adjustState.error}
        </p>
      ) : null}

      <ul className="mt-2 divide-y divide-[var(--border)]">
        {roster.map((p) => {
          const isMe = p.id === meId;
          const roleLocked = p.role === "superadmin" || isMe;

          return (
            <li key={p.id} className="py-3">
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="truncate font-medium">{p.username}</p>
                  <p className="text-xs text-[var(--muted)]">
                    {t(`role.${p.role}` as DictKey)}
                    {isMe ? t("admin.you") : ""}
                    {t("admin.matchCount", { count: p.played })}
                  </p>
                </div>

                <div className="flex shrink-0 items-center gap-2">
                  <span className="font-mono text-sm tabular-nums">
                    {p.rating === null ? "—" : p.rating.toFixed(3)}
                    {p.provisional ? "?" : ""}
                  </span>
                  {canManageRoles && !roleLocked ? (
                    <form action={roleAction}>
                      <input type="hidden" name="playerId" value={p.id} />
                      <input
                        type="hidden"
                        name="role"
                        value={p.role === "admin" ? "player" : "admin"}
                      />
                      <button
                        type="submit"
                        disabled={rolePending}
                        className="rounded-lg border border-[var(--border)] px-2.5 py-1.5 text-xs
                          font-semibold disabled:opacity-50"
                      >
                        {p.role === "admin" ? t("admin.removeAdmin") : t("admin.makeAdmin")}
                      </button>
                    </form>
                  ) : null}
                </div>
              </div>

              {canAdjust(p) ? (
              <details className="mt-2">
                <summary className="cursor-pointer text-xs font-semibold text-[var(--accent)]">
                  {t("admin.adjustRating")}
                </summary>
                <form action={adjustAction} className="mt-3 flex flex-col gap-2">
                  <input type="hidden" name="playerId" value={p.id} />
                  <label className="text-xs text-[var(--muted)]">
                    {t("admin.ratingLabel")}
                    <input
                      name="rating"
                      className="field mt-1 py-2 text-sm"
                      type="number"
                      step="0.001"
                      min={2}
                      max={8}
                      defaultValue={p.rating?.toFixed(3) ?? "3.500"}
                      required
                    />
                  </label>
                  <label className="text-xs text-[var(--muted)]">
                    {t("admin.reliabilityOptional")}
                    <input
                      name="reliability"
                      className="field mt-1 py-2 text-sm"
                      type="number"
                      step="1"
                      min={0}
                      max={100}
                      placeholder={t("admin.reliabilityPlaceholder")}
                    />
                  </label>
                  <input
                    name="note"
                    className="field py-2 text-sm"
                    placeholder={t("admin.whyOptional")}
                    maxLength={120}
                  />
                  <button
                    type="submit"
                    disabled={adjustPending}
                    className="rounded-lg border border-[var(--border)] px-3 py-2 text-xs font-semibold
                      disabled:opacity-50"
                  >
                    {adjustPending ? t("common.saving") : t("admin.overrideRating")}
                  </button>
                  <p className="text-xs text-[var(--muted)]">{t("admin.adjustNote")}</p>
                </form>
              </details>
              ) : null}

              {canDelete && p.id !== meId && p.role !== "superadmin" ? (
                <div className="mt-1.5">
                  <button
                    type="button"
                    disabled={delPending}
                    onClick={() => {
                      if (armedDelete !== p.id) {
                        setArmedDelete(p.id);
                        return;
                      }
                      const data = new FormData();
                      data.set("playerId", p.id);
                      startTransition(() => {
                        delAction(data);
                        setArmedDelete(null);
                      });
                    }}
                    className={`text-xs font-semibold underline disabled:opacity-50 ${
                      armedDelete === p.id ? "text-[var(--danger)]" : "text-[var(--muted)]"
                    }`}
                  >
                    {armedDelete === p.id
                      ? t("admin.deleteConfirm", { name: p.username })
                      : t("admin.deleteAccount")}
                  </button>
                  {armedDelete === p.id ? (
                    <p className="hint">{t("admin.deleteHint")}</p>
                  ) : null}
                </div>
              ) : null}

              {/* The server applies the same rule; hiding it is a courtesy. */}
              {canResetPin(meRole, p.role) ? <ResetPinForm playerId={p.id} /> : null}
            </li>
          );
        })}
      </ul>

      {canManageRoles ? (
        <p className="hint mt-4">{t("admin.roleNote")}</p>
      ) : null}
    </section>
  );
}

/**
 * One form per row, with its own state, so the outcome lands under the PIN
 * that was just typed. One state shared by every row showed the refusal at the
 * top of a 120-player list, where nobody looked: an admin would set 1111, see
 * nothing, and tell the player a PIN that had never been saved.
 */
function ResetPinForm({ playerId }: { playerId: string }) {
  const t = useT();
  const [state, action, pending] = useActionState(resetPinAction, {} as FormState);
  return (
    <details id={resetPinRowId(playerId)} className="mt-1.5">
      <summary className="cursor-pointer text-xs font-semibold text-[var(--muted)]">
        {t("admin.resetPin")}
      </summary>
      <form action={action} className="mt-3 flex gap-2">
        <input type="hidden" name="playerId" value={playerId} />
        <input
          name="pin"
          className="field py-2 text-sm"
          inputMode="numeric"
          pattern="\d{4,6}"
          placeholder={t("admin.newPinPlaceholder")}
          required
        />
        <button
          type="submit"
          disabled={pending}
          className="shrink-0 rounded-lg border border-[var(--border)] px-3 text-xs
            font-semibold disabled:opacity-50"
        >
          {t("admin.setPin")}
        </button>
      </form>
      {state.error ? (
        <p role="alert" className="mt-1.5 text-xs font-medium text-[var(--danger)]">{state.error}</p>
      ) : null}
      {state.ok ? (
        <p role="status" className="mt-1.5 text-xs font-medium text-[var(--success)]">{state.ok}</p>
      ) : null}
      <p className="mt-1.5 text-xs text-[var(--muted)]">{t("admin.pinResetNote")}</p>
    </details>
  );
}
