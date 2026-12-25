import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentPlayer } from "@/lib/auth/session";
import { signupState } from "@/lib/auth/signups";
import { LanguageSwitch } from "@/components/LanguageCard";
import { getDb } from "@/lib/db";
import { getLocale, getT } from "@/lib/i18n/server";
import { safePath } from "@/lib/safe-path";
import RegisterForm from "./RegisterForm";

import { titleFor } from "@/lib/i18n/metadata";

export const generateMetadata = titleFor("auth.register");

export default async function RegisterPage({
  searchParams,
}: {
  // Old invite links still carry ?code=…; it is simply ignored now.
  searchParams: Promise<{ next?: string }>;
}) {
  const next = safePath((await searchParams).next, "");
  if (await getCurrentPlayer()) redirect(next || "/");

  const t = await getT();
  const locale = await getLocale();
  const { status } = await signupState(getDb());

  return (
    <main className="mx-auto w-full max-w-md px-5 py-10">
      <h1 className="text-2xl font-bold">{t("auth.registerTitle")}</h1>
      <p className="mt-2 mb-5 text-[var(--muted)]">{t("auth.registerLead")}</p>
      <LanguageSwitch current={locale} />
      {status === "open" ? (
        <RegisterForm next={next} />
      ) : (
        <div className="card">
          <p>{t(status === "closed" ? "err.signupsClosed" : "err.signupsFull")}</p>
          <p className="mt-3 text-sm text-[var(--muted)]">
            {t("auth.alreadyHaveName")}{" "}
            <Link
              href={`/login${next ? `?next=${encodeURIComponent(next)}` : ""}`}
              className="font-medium text-[var(--accent)] underline"
            >
              {t("auth.login")}
            </Link>
          </p>
        </div>
      )}
    </main>
  );
}
