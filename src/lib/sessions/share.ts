/**
 * What a shared session link should say about itself.
 *
 * Pasting a link into a group chat used to produce a card reading "PicklePlay"
 * and nothing else, so the person who received it had to open it to find out
 * whether it was tonight, where, or whether there was still a place. The
 * summary below is what a chat app shows without anyone tapping anything.
 *
 * Split out from the page so it can be unit tested: the interesting parts are
 * the branches (full vs places left, upcoming vs finished), and those are
 * awkward to assert through a rendered <head>.
 */
import type { T } from "@/lib/i18n/translate";
import { courtsTitle } from "./courts";
import { isTeamEvent, teamNames, teamScore } from "./versus";

export interface ShareableSession {
  title: string;
  startsAt: Date;
  location: string | null;
  courtNames: string[];
  maxPlayers: number;
  status: string;
  signedUp: number;
  /** Every game with a score. */
  results: ReadonlyArray<{ scoreA: number | null; scoreB: number | null }>;
  format: string;
  /** Team vs team: what its two teams are called. */
  teamNames: string[] | null;
}

/**
 * Where the club plays. The app's own pages show the reader's time, but only
 * once they run in the reader's browser; a chat app reads a link the way the
 * server sends it, and the server's clock is UTC. That put every link six hours
 * late, and most evenings on the wrong day (fixed in v2.6).
 */
const CLUB_TIME_ZONE = "America/Chicago";

/**
 * The one-line description under a shared link's title.
 *
 * Written for someone who has not opened the app: when, where, and the single
 * fact that decides whether they act — is there room, or is it over.
 */
export function shareDescription(session: ShareableSession, t: T, locale: string): string {
  const when = new Intl.DateTimeFormat(locale, {
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone: CLUB_TIME_ZONE,
  }).format(session.startsAt);

  const where = session.location?.trim();
  const head = where ? t("share.summary", { when, where }) : when;

  if (session.status === "closed") {
    // For two teams the news is who won, not how many games it took.
    return isTeamEvent(session.format) && session.results.length > 0
      ? `${head} · ${t("card.finished")} · ${teamScore(t, teamNames(t, session.teamNames), session.results)}`
      : `${head} · ${t("share.finished", { count: session.results.length })}`;
  }

  const left = session.maxPlayers - session.signedUp;
  const places =
    left > 0 ? t.plural("share.spotsLeft", left, { count: left }) : t("share.full");

  return `${head} · ${t("share.spots", {
    count: session.signedUp,
    max: session.maxPlayers,
    courts: courtsTitle(t, session.courtNames),
  })} · ${places}`;
}
