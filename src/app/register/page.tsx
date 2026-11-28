import { redirect } from "next/navigation";
import { getCurrentPlayer } from "@/lib/auth/session";
import { LanguageSwitch } from "@/components/LanguageCard";
import { getLocale, getT } from "@/lib/i18n/server";
import RegisterForm from "./RegisterForm";

import { titleFor } from "@/lib/i18n/metadata";

export const generateMetadata = titleFor("auth.register");

export default async function RegisterPage({
  searchParams,
}: {
  // Old invite links still carry ?code=…; it is simply ignored now.
  searchParams: Promise<{ next?: string }>;
}) {
  const { next } = await searchParams;
  if (await getCurrentPlayer()) redirect(next?.startsWith("/") ? next : "/");

  const t = await getT();
  const locale = await getLocale();

  return (
    <main className="mx-auto w-full max-w-md px-5 py-10">
      <h1 className="text-2xl font-bold">{t("auth.registerTitle")}</h1>
      <p className="mt-2 mb-5 text-[var(--muted)]">{t("auth.registerLead")}</p>
      <LanguageSwitch current={locale} />
      <RegisterForm next={next ?? ""} />
    </main>
  );
}
