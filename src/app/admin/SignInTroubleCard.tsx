"use client";

import LocalDateTime from "@/components/LocalDateTime";
import { canResetPin } from "@/lib/auth/policy";
import type { SignInTrouble } from "@/lib/auth/signin-trouble";
import type { Role } from "@/lib/auth/types";
import { useT } from "@/lib/i18n/client";
import { resetPinRowId } from "./RosterCard";

/**
 * Open the reset form in the player's own row and go there. The form isn't
 * repeated here because a successful reset takes the player off this card, and
 * the confirmation would vanish with them.
 */
function openReset(playerId: string) {
  const row = document.getElementById(resetPinRowId(playerId)) as HTMLDetailsElement | null;
  if (!row) return;
  row.open = true;
  row.scrollIntoView({ block: "center" });
  row.querySelector<HTMLInputElement>("input[name=pin]")?.focus({ preventScroll: true });
}

export default function SignInTroubleCard({ players, meRole }: { players: SignInTrouble[]; meRole: Role }) {
  const t = useT();
  if (players.length === 0) return null;
  return (
    <section className="card mt-5">
      <h2 className="text-sm font-medium text-[var(--muted)]">{t("admin.trouble")}</h2>
      <p className="hint">{t("admin.troubleHint")}</p>
      <ul className="mt-2 divide-y divide-[var(--border)]">
        {players.map((p) => (
          <li key={p.id} className="flex items-center justify-between gap-3 py-2.5">
            <div className="min-w-0">
              <p className="truncate font-medium">{p.username}</p>
              <p className="text-xs text-[var(--muted)]">
                {t.plural("admin.troubleTries", p.tries, { count: p.tries })}
                {" · "}
                <LocalDateTime iso={p.lastAt.toISOString()} withWeekday={false} />
              </p>
              {p.signedIn ? (
                <p className="text-xs text-[var(--muted)]">{t("admin.troubleSignedIn")}</p>
              ) : null}
              {canResetPin(meRole, p.role) ? null : (
                <p className="text-xs text-[var(--muted)]">
                  {t(p.role === "superadmin" ? "err.superadminPin" : "err.adminPinNeedsSuper")}
                </p>
              )}
            </div>
            {canResetPin(meRole, p.role) ? (
              <button
                type="button"
                onClick={() => openReset(p.id)}
                className="shrink-0 rounded-lg border border-[var(--border)] px-3 py-2 text-xs font-semibold"
              >
                {t("admin.resetPin")}
              </button>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}
