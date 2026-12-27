/**
 * "Hide scored matches" on Matchups, remembered for the rest of the session.
 *
 * It used to live in the page only, so changing tabs, opening a profile or the
 * phone reloading the app in someone's pocket cleared it, and people were
 * checking the box again after every game.
 *
 * Kept in a cookie, not the database: it is one person's view of one night. And
 * not in localStorage, because the server can read a cookie, so the page arrives
 * already filtered instead of showing every match and then dropping most of
 * them under somebody's thumb.
 *
 * The name carries both the session and the player, so the next session starts
 * unchecked and nobody inherits the choice of whoever used the phone before.
 */

/** Longer than a night, and the most Safari allows for a cookie set by a page. */
const MAX_AGE_SECONDS = 7 * 24 * 60 * 60;

/**
 * Where the choice is kept, or null when it isn't: people open a finished
 * session to look at the scores, so that one always starts with all of them.
 */
export function hideScoredCookie(
  session: { id: string; status: string },
  playerId: string | undefined,
): string | null {
  if (session.status === "closed") return null;
  return `pp_hide_scored_${session.id}_${playerId ?? "guest"}`;
}

/** Reads the choice out of `document.cookie`. */
export function isHideScored(cookies: string, name: string): boolean {
  return cookies.split("; ").includes(`${name}=1`);
}

/** What to assign to `document.cookie`. Unchecking the box removes the cookie. */
export function hideScoredEntry(name: string, on: boolean): string {
  return `${name}=1; path=/; max-age=${on ? MAX_AGE_SECONDS : 0}; samesite=lax`;
}
