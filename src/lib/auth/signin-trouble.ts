import { and, desc, eq, gte, sql } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { authTokens, loginAttempts, players } from "@/lib/db/schema";
import type { Role } from "./types";

export interface SignInTrouble {
  id: string;
  username: string;
  role: Role;
  /** Wrong PINs since they last got in. */
  tries: number;
  lastAt: Date;
  /** A sign-in that hasn't expired. The device may have lost it, so only "may still be signed in". */
  signedIn: boolean;
}

/**
 * Players who typed a wrong PIN and have not got in since, latest first.
 *
 * A right PIN or an admin reset deletes a name's attempts, so whatever is left
 * is unresolved. Nobody used to see these rows, and players stayed out for
 * weeks before anyone knew. Real accounts only: a name nobody has may well be
 * something typed into the wrong box, and it is not ours to show. Attempts from
 * before the account existed don't count either: that is a newcomer who tried
 * Log in first and then signed up, and resetting their PIN would lock them out.
 */
export async function signInTrouble(): Promise<SignInTrouble[]> {
  const lastAt = sql<Date>`max(${loginAttempts.attemptedAt})`.mapWith(loginAttempts.attemptedAt);
  return getDb()
    .select({
      id: players.id,
      username: players.username,
      role: players.role,
      tries: sql<number>`count(*)::int`,
      lastAt,
      signedIn: sql<boolean>`exists (select 1 from ${authTokens}
        where ${authTokens.playerId} = ${players.id} and ${authTokens.expiresAt} > now())`,
    })
    .from(loginAttempts)
    .innerJoin(players, eq(players.usernameLower, loginAttempts.usernameLower))
    .where(and(
      eq(loginAttempts.succeeded, false),
      eq(players.active, true),
      gte(loginAttempts.attemptedAt, players.createdAt),
    ))
    .groupBy(players.id)
    .orderBy(desc(lastAt));
}
