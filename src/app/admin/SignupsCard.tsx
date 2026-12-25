"use client";

import { ActionError, useServerAction } from "@/components/useServerAction";
import type { SignupState } from "@/lib/auth/signups";
import { useT } from "@/lib/i18n/client";
import { setSignupsAction } from "./actions";

/** Whether new accounts are being taken. Every admin sees it; the super admin holds the switch. */
export default function SignupsCard({
  status,
  recent,
  limit,
  canManage,
}: Pick<SignupState, "status" | "recent"> & { limit: number; canManage: boolean }) {
  const t = useT();
  const { run, pending, error } = useServerAction();
  const closed = status === "closed";
  return (
    <section className="card mt-5">
      <h2 className="text-sm font-medium text-[var(--muted)]">{t("admin.signups")}</h2>
      <div className="mt-2 flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className={`font-medium ${status === "open" ? "" : "text-[var(--danger)]"}`}>
            {t(`admin.signups.${status}`)}
          </p>
          <p className="text-xs text-[var(--muted)]">{t("admin.signupsRecent", { count: recent, limit })}</p>
        </div>
        {canManage ? (
          <button
            type="button"
            disabled={pending}
            onClick={() => run(() => setSignupsAction(closed))}
            className="shrink-0 rounded-lg border border-[var(--border)] px-3 py-2 text-xs font-semibold
              disabled:opacity-50"
          >
            {pending ? t("common.saving") : t(closed ? "admin.signupsReopen" : "admin.signupsClose")}
          </button>
        ) : null}
      </div>
      <ActionError error={error} />
      {canManage ? <p className="hint">{t("admin.signupsHint")}</p> : null}
    </section>
  );
}
