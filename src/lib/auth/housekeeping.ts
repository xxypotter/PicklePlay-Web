import { and, eq, lt, notExists, or, sql } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { authTokens, loginAttempts, players } from "@/lib/db/schema";

/** A month for real usernames: the Admin page lists them as trouble signing in. */
const ATTEMPTS_KEEP_DAYS = 30;
/** A week for names nobody has, which nothing reads after the sign-in limits. */
const UNKNOWN_KEEP_DAYS = 7;

/**
 * Delete what the login system no longer reads.
 *
 * An expired token is already refused by every lookup, and an old login attempt
 * no longer counts toward any limit — but neither was ever removed, so both
 * tables grew for as long as the app ran. Run from the weekly cron, which
 * already exists for the backup; nothing here needs its own clock.
 */
export async function pruneAuthTables(): Promise<{ tokens: number; attempts: number }> {
  const db = getDb();
  const tokens = await db.delete(authTokens).where(lt(authTokens.expiresAt, new Date())).returning({ id: authTokens.id });
  const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000);
  const attempts = await db
    .delete(loginAttempts)
    .where(
      or(
        lt(loginAttempts.attemptedAt, daysAgo(ATTEMPTS_KEEP_DAYS)),
        and(
          lt(loginAttempts.attemptedAt, daysAgo(UNKNOWN_KEEP_DAYS)),
          notExists(
            db.select({ one: sql`1` }).from(players).where(eq(players.usernameLower, loginAttempts.usernameLower)),
          ),
        ),
      ),
    )
    .returning({ id: loginAttempts.id });
  return { tokens: tokens.length, attempts: attempts.length };
}
