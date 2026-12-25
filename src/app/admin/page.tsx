import { desc, eq } from "drizzle-orm";
import { notFound } from "next/navigation";
import TopBar from "@/components/TopBar";
import {
  canManageRoles,
  canManageSignups,
  canRecomputeRatings,
  canRunBackup,
  isAtLeast,
} from "@/lib/auth/policy";
import { getCurrentPlayer } from "@/lib/auth/session";
import { signInTrouble } from "@/lib/auth/signin-trouble";
import { SIGNUP_DAILY_LIMIT, signupState } from "@/lib/auth/signups";
import type { Role } from "@/lib/auth/types";
import { getDb } from "@/lib/db";
import { sortByUsername } from "@/lib/players/sort";
import { auditLog, players, playerStats } from "@/lib/db/schema";
import { getT } from "@/lib/i18n/server";
import { careerOf } from "@/lib/profile/queries";
import BackupCard from "./BackupCard";
import DeletedSessions, { type DeletionEntry } from "./DeletedSessions";
import RosterCard from "./RosterCard";
import SignInTroubleCard from "./SignInTroubleCard";
import SignupsCard from "./SignupsCard";

import { titleFor } from "@/lib/i18n/metadata";

export const generateMetadata = titleFor("admin.title");

export default async function AdminPage() {
  const me = await getCurrentPlayer();
  // 404 rather than 403: don't confirm the page exists to someone who can't use it.
  if (!me || (me.role !== "admin" && me.role !== "superadmin")) notFound();

  const t = await getT(me.locale);
  const db = getDb();

  /*
   * Deleted sessions are the super admin's to see and nobody else's. Gated on
   * the query as well as the render, so an admin's page never even loads them.
   */
  const isSuper = isAtLeast(me.role, "superadmin");
  const deletions: DeletionEntry[] = isSuper
    ? (
        await db
          .select({
            id: auditLog.id,
            at: auditLog.createdAt,
            detail: auditLog.detail,
            actor: players.username,
          })
          .from(auditLog)
          .leftJoin(players, eq(players.id, auditLog.actorId))
          .where(eq(auditLog.action, "session.delete"))
          .orderBy(desc(auditLog.createdAt))
          .limit(30)
      ).map((r) => ({ id: r.id, at: r.at, detail: r.detail, actor: r.actor }))
    : [];
  const [rosterRows, lastBackupRow, trouble, signups] = await Promise.all([
    db
      .select({
        id: players.id,
        username: players.username,
        role: players.role,
        rating: playerStats.rating,
        reliability: playerStats.reliability,
        provisional: playerStats.provisional,
        selfDeclared: playerStats.selfDeclared,
        localMatches: playerStats.localMatches,
      })
      .from(players)
      .leftJoin(playerStats, eq(playerStats.playerId, players.id)),
    // A backup nobody can confirm ran is barely a backup. actorId is null when
    // the weekly cron did it, set when someone pressed the button.
    db
      .select({ at: auditLog.createdAt, actorId: auditLog.actorId })
      .from(auditLog)
      .where(eq(auditLog.action, "backup.run"))
      .orderBy(desc(auditLog.createdAt))
      .limit(1),
    signInTrouble(),
    signupState(db),
  ]);

  /*
   * Alphabetical, not newest-first. The roster used to be ordered by signup
   * date, which is meaningless once there are thirty names: you cannot scan
   * for someone under a rule you don't know. Same ordering as every other
   * player list in the app.
   */
  const career = await careerOf(rosterRows.map((p) => p.id));
  const roster = sortByUsername(rosterRows.map((p) => ({ ...p, played: career.get(p.id)?.played ?? 0 })));

  const lastBackup = lastBackupRow[0]
    ? {
        iso: lastBackupRow[0].at.toISOString(),
        automatic: lastBackupRow[0].actorId === null,
      }
    : null;

  return (
    <>
      <TopBar title={t("admin.title")} back="/me" />
      <main className="screen pt-4">
      <SignInTroubleCard players={trouble} meRole={me.role} />
      {/*
        The controls are the owner's: the response reveals whether the deploy
        holds a working token and which repo it writes to. Everyone else gets
        the one thing they'd actually want to know — that it happens, and that
        it happened recently.
      */}
      {canRunBackup(me.role) ? (
        <BackupCard
          configured={!!process.env.BACKUP_GITHUB_REPO && !!process.env.BACKUP_GITHUB_TOKEN}
          lastBackup={lastBackup}
        />
      ) : (
        <section className="card mt-5">
          <h2 className="text-sm font-medium text-[var(--muted)]">{t("admin.backup")}</h2>
          <p className="hint">{t("admin.backupPlayerNote")}</p>
        </section>
      )}

      <SignupsCard
        status={signups.status}
        recent={signups.recent}
        limit={SIGNUP_DAILY_LIMIT}
        canManage={canManageSignups(me.role)}
      />

      <RosterCard
        roster={roster.map((p) => ({ ...p, role: p.role as Role }))}
        canManageRoles={canManageRoles(me.role)}
        canRecompute={canRecomputeRatings(me.role)}
        canDelete={isAtLeast(me.role, "superadmin")}
        meRole={me.role}
        meId={me.id}
      />

      {isSuper ? <DeletedSessions entries={deletions} t={t} /> : null}
      </main>
    </>
  );
}
