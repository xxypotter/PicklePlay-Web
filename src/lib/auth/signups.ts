/**
 * Whether a new account can be created right now.
 *
 * Nothing has to be typed to sign up (2026-11-28), so anyone with the link can.
 * Two brakes stand in for the old invite code: a super admin can close
 * sign-ups, and a day takes at most SIGNUP_DAILY_LIMIT new accounts.
 */
import { eq, sql } from "drizzle-orm";
import type { getDb } from "@/lib/db";
import { players, ratingSeeds, settings } from "@/lib/db/schema";
import { inTransaction, type Transaction } from "@/lib/db/transaction";

/** Per rolling 24 hours. The busiest day so far had 18. */
export const SIGNUP_DAILY_LIMIT = 40;
const OPEN_KEY = "signups_open";
/** Serializes sign-ups so the count can't be raced. Not 72417001 (recompute) or 72417002 (login). */
const SIGNUP_LOCK = 72417003;

export interface SignupState {
  /** `closed` by a super admin, or `full` for the day. */
  status: "open" | "closed" | "full";
  /** Accounts created in the last 24 hours. */
  recent: number;
  /** Nobody has an account yet: the next one becomes the owner, whatever the switch says. */
  first: boolean;
}

export async function signupState(db: Transaction | ReturnType<typeof getDb>): Promise<SignupState> {
  // Same query builder on both clients, as in swiss/history.ts.
  const q = db as Transaction;
  const [[counts], [open]] = await Promise.all([
    q.select({
      total: sql<number>`count(*)::int`,
      recent: sql<number>`count(*) filter (where ${players.createdAt} > now() - interval '24 hours')::int`,
    }).from(players),
    q.select({ value: settings.value }).from(settings).where(eq(settings.key, OPEN_KEY)),
  ]);
  const first = counts.total === 0;
  const status = first ? "open"
    : open?.value === "false" ? "closed"
    : counts.recent >= SIGNUP_DAILY_LIMIT ? "full"
    : "open";
  return { status, recent: counts.recent, first };
}

export async function setSignupsOpen(db: ReturnType<typeof getDb>, open: boolean, by: string): Promise<void> {
  const row = { value: String(open), updatedAt: new Date(), updatedBy: by };
  await db.insert(settings).values({ key: OPEN_KEY, ...row }).onConflictDoUpdate({ target: settings.key, set: row });
}

/**
 * Create the account and its starting rating together, or say why not.
 *
 * Checked here even though the page and the action already looked: the lock
 * makes this the count that decides. The first account ever created owns the
 * group and is the only one who can grant admin.
 */
export async function createAccount(
  player: Pick<typeof players.$inferInsert, "username" | "usernameLower" | "pinHash" | "gender">,
  seed: Pick<typeof ratingSeeds.$inferInsert, "rating" | "declaredReliability" | "source">,
): Promise<{ playerId: string } | { refused: "closed" | "full" }> {
  return inTransaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(${SIGNUP_LOCK})`);
    const { status, first } = await signupState(tx);
    if (status !== "open") return { refused: status };

    const [{ id }] = await tx
      .insert(players)
      .values({ ...player, role: first ? "superadmin" : "player" })
      .returning({ id: players.id });
    await tx.insert(ratingSeeds).values({ ...seed, playerId: id, createdBy: id });
    return { playerId: id };
  });
}
