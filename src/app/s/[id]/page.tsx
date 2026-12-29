import { and, asc, eq, sql } from "drizzle-orm";
import type { Metadata } from "next";
import { cookies, headers } from "next/headers";
import Link from "next/link";
import { notFound } from "next/navigation";
import LiveRefresh from "@/components/LiveRefresh";
import LocalDateTime from "@/components/LocalDateTime";
import Tabs from "@/components/Tabs";
import TopBar, { safeFrom } from "@/components/TopBar";
import {
  canManageSessions,
  canOrganizeSession,
  canOrganizeTeamEvents,
  canScoreMatch,
  canSeeSession,
  canVoidMatch,
} from "@/lib/auth/policy";
import { getCurrentPlayer } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { matches, players, playerStats, sessions, signups } from "@/lib/db/schema";
import { closeStaleSessions } from "@/lib/sessions/auto-close";
import { hideScoredCookie } from "@/lib/sessions/hide-scored";
import { getAllRounds, getSessionStandings } from "@/lib/sessions/queries";
import { bracketFrom, teamRowsFrom } from "@/lib/sessions/team-view";
import { pairPlaces, withoutPair } from "@/lib/sessions/lineup";
import { isTeamEvent, playedFor, teamNames, teamScore } from "@/lib/sessions/versus";
import type { DictKey } from "@/lib/i18n/dictionaries/en";
import { getLocale, getT } from "@/lib/i18n/server";
import { shareDescription } from "@/lib/sessions/share";
import RsvpButtons, { type MyState } from "./RsvpButtons";
import MlpCourtHint from "@/components/mlp/MlpCourtHint";
import MlpBoard from "@/components/mlp/MlpBoard";
import { getMlpData } from "@/lib/mlp/queries";
import SwissPanel from "@/components/swiss/SwissPanel";
import { getSwissView } from "@/lib/swiss/view";
import Schedule from "./Schedule";
import ShareLink from "./ShareLink";
import MedalBracket from "./MedalBracket";
import PairLineup from "./PairLineup";
import PairStandings from "./PairStandings";
import PairTimetable from "./PairTimetable";
import Standings from "./Standings";
import TeamStandings from "./TeamStandings";
import VersusScore from "./VersusScore";
import { DeleteSessionButton, EndSessionButton } from "./play/PlayControls";


/**
 * A shared link should introduce itself.
 *
 * Sessions get pasted into group chats, and the chat app renders whatever Open
 * Graph tags it finds. Without these it showed the app name and nothing else,
 * so a link was indistinguishable from any other link to anyone who hadn't
 * already opened it.
 *
 * Deliberately not gated on being signed in: the whole point is that the
 * recipient hasn't signed up yet. Nothing here is private that the session page
 * doesn't already show to a logged-out visitor holding the link.
 */
export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const { id } = await params;
  const db = getDb();

  const found = await db
    .select({
      title: sessions.title,
      isPrivate: sessions.isPrivate,
      startsAt: sessions.startsAt,
      location: sessions.location,
      courtNames: sessions.courtNames,
      maxPlayers: sessions.maxPlayers,
      status: sessions.status,
      format: sessions.format,
      teamNames: sessions.teamNames,
    })
    .from(sessions)
    .where(eq(sessions.id, id))
    .limit(1);

  const me = await getCurrentPlayer();
  const locale = await getLocale(me?.locale);
  const t = await getT(me?.locale);

  const session = found[0];
  if (!session || session.isPrivate) return { title: `${t("session.title")} · ${t("app.name")}` };

  const [[signedUp], played] = await Promise.all([
    db
      .select({ n: sql<number>`count(*)::int` })
      .from(signups)
      .where(and(eq(signups.sessionId, id), eq(signups.state, "in"))),
    db
      .select({ scoreA: matches.scoreA, scoreB: matches.scoreB })
      .from(matches)
      .where(and(eq(matches.sessionId, id), eq(matches.status, "completed"))),
  ]);

  const description = shareDescription(
    {
      ...session,
      signedUp: signedUp?.n ?? 0,
      results: played,
    },
    t,
    locale,
  );

  const heading = `${session.title} · ${t("app.name")}`;

  return {
    title: heading,
    description,
    openGraph: {
      type: "website",
      title: session.title,
      description,
      siteName: t("app.name"),
      locale,
    },
    twitter: { card: "summary_large_image", title: session.title, description },
  };
}

type TabKey = "info" | "standings" | "schedule";

export default async function SessionPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ tab?: string; from?: string }>;
}) {
  const { id } = await params;
  const { tab, from } = await searchParams;
  const active: TabKey =
    tab === "standings" ? "standings" : tab === "schedule" ? "schedule" : "info";

  const db = getDb();

  // Sweep before reading, so a night nobody ended shows as finished.
  await closeStaleSessions();

  const found = await db.select().from(sessions).where(eq(sessions.id, id)).limit(1);
  const session = found[0];
  if (!session) notFound();

  const [me, roster, allRounds, standings, headerList] = await Promise.all([
    getCurrentPlayer(),
    db
      .select({
        playerId: signups.playerId,
        username: players.username,
        state: signups.state,
        waitlistPos: signups.waitlistPos,
        addedByOrganizer: signups.addedByOrganizer,
        attended: signups.attended,
        rating: playerStats.rating,
        provisional: playerStats.provisional,
        side: signups.side,
        groupNo: signups.groupNo,
        seatNo: signups.seatNo,
      })
      .from(signups)
      .innerJoin(players, eq(players.id, signups.playerId))
      .leftJoin(playerStats, eq(playerStats.playerId, signups.playerId))
      .where(eq(signups.sessionId, id))
      .orderBy(asc(signups.createdAt)),
    getAllRounds(id, session.courtNames, undefined, { waitingBeyondCourts: session.format === "swiss" }),
    getSessionStandings(id),
    headers(),
  ]);

  const t = await getT(me?.locale);

  /*
   * A private session is not merely hidden from the lists — holding the link
   * isn't enough either, or "hidden" would mean "unlisted" and one forwarded
   * message would undo it. Same answer as a session that doesn't exist.
   */
  if (!canSeeSession(me, session, roster.some((r) => r.playerId === me?.id))) {
    notFound();
  }

  /*
   * Everyone confirmed, and separately everyone still expected to play.
   *
   * These are the same set until the organizer marks a no-show, at which point
   * that person's place is free — so the counts have to follow attendance, or
   * the page reads "5/4" and the RSVP button claims a full session with an
   * empty court. The absent player stays listed, struck through, rather than
   * vanishing from a night they signed up for.
   */
  const confirmed = roster.filter((r) => r.state === "in");
  const playing = confirmed.filter((r) => r.attended);
  const waiting = roster.filter((r) => r.state === "waitlist");
  const mine = me ? roster.find((r) => r.playerId === me.id) : undefined;
  const myState: MyState = (mine?.state as MyState) ?? "out";

  const host = headerList.get("host") ?? "localhost:3000";
  const proto =
    headerList.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");

  /*
   * Running a session belongs to whoever organized it, not to the admin role
   * in general (§3). Scoring is deliberately wider while the night is live —
   * anyone on court, plus any admin on hand — and narrows to the organizer
   * once the session closes and the result becomes a record.
   */
  const organizer = !!me && canOrganizeSession(me, session);
  /*
   * Any admin may copy a finished session — copying only pre-fills the create
   * form, which any admin can already use — not just the one who ran it. Except
   * a team event, whose format isn't on every admin's form.
   */
  const canCopy =
    session.status === "closed" &&
    !!me &&
    canManageSessions(me.role) &&
    (!isTeamEvent(session.format) || canOrganizeTeamEvents(me));
  const canScoreAny = !!me && canScoreMatch(me, session, false);
  const canScoreMine = !!me && canScoreMatch(me, session, true);
  const spotsLeft = Math.max(0, session.maxPlayers - playing.length);

  // Read here as well as in the browser, so that Matchups arrives already filtered.
  const hideCookie = hideScoredCookie(session, me?.id);
  const hideSaved = hideCookie !== null && (await cookies()).get(hideCookie)?.value === "1";

  // A voided match isn't waiting for a score; it has been taken out.
  const unscored = allRounds.flatMap((r) => r.matches).filter((m) => !m.completed && !m.voided).length;

  /*
   * Fixed partners is read as teams — the pair is the competitor, so the table
   * ranks pairs and the medal goes to both halves of the one that won it. The
   * bracket sits above, because "who won the night" is the first thing anybody
   * opens this tab for and the table alone does not answer it.
   */
  const mlp = session.format === "mlp" ? await getMlpData(id) : null;
  const swiss = session.format === "swiss" ? await getSwissView(id, session.swissSeeded) : null;
  // Team vs team: what the two teams are called.
  const versus = isTeamEvent(session.format) ? teamNames(t, session.teamNames) : null;
  // The same with fixed pairs: how many there are, and who is in them.
  const groupPairs = session.format === "versus_pairs" ? (session.groupPairs ?? []) : null;
  const places = groupPairs && pairPlaces(groupPairs, confirmed);
  const inDraw = allRounds.some((r) =>
    r.matches.some((m) => [...m.teamA, ...m.teamB].some((p) => p.id === me?.id)),
  );
  const completed = allRounds.flatMap((r) => r.matches).filter((m) => m.completed);
  const isFixed = session.format === "fixed";
  const teamRows = isFixed
    ? teamRowsFrom(allRounds, new Map(standings.map((r) => [r.playerId, r.ratingDelta])))
    : [];
  const bracket = isFixed ? bracketFrom(allRounds) : null;
  const base = `/s/${id}`;
  // A session is reached from Home, My sessions, the play console, or a shared
  // link. Only the caller knows which, so back follows `from` and falls back
  // to Home for a link opened cold.
  const backTo = safeFrom(from, "/");

  /** Tab links must carry `from`, or switching tabs would strip it. */
  const here = (key: TabKey) => {
    const q = new URLSearchParams();
    if (key !== "info") q.set("tab", key);
    if (backTo !== "/") q.set("from", backTo);
    const s = q.toString();
    return s ? `${base}?${s}` : base;
  };
  // Tapping a name and coming back should land on the tab you left.
  const backHere = here(active);

  return (
    <>
      {/* Scores are usually entered by one person on their own phone. */}
      <LiveRefresh active={session.status === "live"} />
      <TopBar title={session.title} back={backTo} />
      <Tabs
        active={active}
        items={[
          { key: "info", label: t("session.tab.info"), href: here("info") },
          { key: "standings", label: t("session.tab.standings"), href: here("standings") },
          { key: "schedule", label: t("session.tab.schedule"), href: here("schedule") },
        ]}
      />

      <main className="screen pt-4">
        {mlp && active === "schedule" ? <MlpCourtHint teams={session.maxPlayers/4} courts={session.courtNames} /> : null}
        {/*
          Each tab answers one question. Pinning "your next match" on all three
          assumed rounds get played in order, which they don't — so scores now
          live only on Matchups, where you find the match you actually played.
        */}
        {active === "standings" ? (
          <>
            {bracket ? (
              <MedalBracket bracket={bracket} meId={me?.id} locale={me?.locale} />
            ) : null}
            {mlp ? <MlpBoard data={mlp} sessionId={id} /> : swiss ? (
              <SwissPanel view={swiss} meId={me?.id} locale={me?.locale} />
            ) : isFixed ? (
              <TeamStandings rows={teamRows} meId={me?.id} locale={me?.locale} />
            ) : versus && groupPairs && places ? (
              <PairStandings
                rounds={allRounds}
                names={versus}
                groupPairs={groupPairs}
                places={places}
                standings={standings}
                mySide={mine?.side}
                meId={me?.id}
                finished={session.status === "closed"}
                locale={me?.locale}
              />
            ) : (
              <>
                {versus ? (
                  <VersusScore
                    rounds={allRounds}
                    names={versus}
                    mySide={mine?.side}
                    finished={session.status === "closed"}
                    locale={me?.locale}
                  />
                ) : null}
                <Standings
                  rows={standings}
                  meId={me?.id}
                  backHere={backHere}
                  locale={me?.locale}
                  teamOf={versus ? playedFor(allRounds, versus) : undefined}
                />
              </>
            )}
          </>
        ) : active === "schedule" && versus && groupPairs && places && allRounds.length === 0 ? (
          <PairTimetable
            groupPairs={groupPairs}
            courtNames={session.courtNames}
            places={places}
            names={versus}
            meId={me?.id}
            locale={me?.locale}
          />
        ) : active === "schedule" ? (
          <>
            {groupPairs && session.status === "live" ? (
              <p className="hint mb-3 text-center">{t("pairs.nextGame")}</p>
            ) : null}
            <Schedule
              rounds={allRounds}
              meId={me?.id}
              canScoreAny={canScoreAny}
              canScoreMine={canScoreMine}
              canVoid={!!me && canVoidMatch(me)}
              canClear={organizer}
              hideCookie={hideCookie}
              hideSaved={hideSaved}
              teamNames={versus}
            />
          </>
        ) : (
          <>
            <section className="card relative overflow-hidden">
              {session.status === "closed" ? <span className="ribbon">{t("card.finished")}</span> : null}

              <dl className="flex flex-col gap-2 text-sm">
                <InfoRow icon="🕐" label={t("session.when")}>
                  <LocalDateTime iso={session.startsAt.toISOString()} />
                </InfoRow>
                {session.location ? (
                  <InfoRow icon="📍" label={t("session.where")}>
                    {session.location}
                  </InfoRow>
                ) : null}
                <InfoRow icon="🏟" label={t("session.courts")}>
                  {session.courtNames.join(", ")}
                </InfoRow>
                <InfoRow icon="🎾" label={t("session.format")}>
                  {t(`format.${session.format}` as DictKey)}
                </InfoRow>
                {versus && completed.length > 0 ? (
                  <InfoRow icon="🏆" label={t("session.score")}>
                    <span className="font-semibold">{teamScore(t, versus, completed)}</span>
                  </InfoRow>
                ) : null}
                <InfoRow icon="👥" label={t("session.signedUp")}>
                  <span className="font-semibold text-[var(--accent)]">
                    {playing.length}/{session.maxPlayers}
                  </span>
                  {waiting.length > 0 ? ` · ${t("card.waiting", { count: waiting.length })}` : ""}
                </InfoRow>
                <InfoRow icon="⭐" label={t("session.rated")}>
                  {session.rated ? t("session.rated.yes") : t("session.rated.no")}
                </InfoRow>
                {session.isPrivate ? (
                  <InfoRow icon="🔒" label={t("session.private")}>
                    {t("session.private.yes")}
                  </InfoRow>
                ) : null}
              </dl>

              {session.notes ? (
                <p className="mt-3 whitespace-pre-line border-t border-[var(--border)] pt-3 text-sm text-[var(--muted)]">
                  {session.notes}
                </p>
              ) : null}
            </section>

            <div className="mt-3">
              {me ? (
                session.status === "closed" ? (
                  <p className="card text-center text-sm text-[var(--muted)]">
                    {t("session.finished")}
                  </p>
                ) : (mlp || swiss) && allRounds.length>0 ? <p className="card hint">{t(mlp ? "mlp.locked" : "swiss.locked")}</p>
                : groupPairs && inDraw && mine?.seatNo ? <p className="card hint">{t("pairs.mine")}</p> : (
                  <RsvpButtons
                    sessionId={id}
                    state={myState}
                    full={spotsLeft === 0}
                    addedByOrganizer={mine?.addedByOrganizer ?? false}
                  />
                )
              ) : (
                /*
                 * Someone opening a shared link may not have an account yet,
                 * so offer sign-up as well as log in, and bring both back here
                 * afterwards rather than dumping them on the home page.
                 */
                <div className="flex flex-col gap-2">
                  <Link
                    href={`/register?next=${encodeURIComponent(`/s/${id}`)}`}
                    className="btn-primary block text-center"
                  >
                    {t("session.join.create")}
                  </Link>
                  <Link
                    href={`/login?next=${encodeURIComponent(`/s/${id}`)}`}
                    className="btn-ghost block text-center"
                  >
                    {t("session.join.login")}
                  </Link>
                </div>
              )}
            </div>

            <div className="mt-3">
              <ShareLink url={`${proto}://${host}/s/${id}`} title={session.title} />
            </div>

            {versus && groupPairs && places ? (
              <>
                <PairLineup
                  groupPairs={groupPairs}
                  places={places}
                  names={versus}
                  meId={me?.id}
                  backHere={backHere}
                  locale={me?.locale}
                />
                {withoutPair(groupPairs, confirmed).length > 0 ? (
                  <Roster
                    title={t("pairs.none", { count: withoutPair(groupPairs, confirmed).length })}
                    rows={withoutPair(groupPairs, confirmed)}
                    empty=""
                    backHere={backHere}
                  />
                ) : null}
              </>
            ) : versus && confirmed.length > 0 ? (
              ([1, 2, null] as const).map((side) => {
                const team = confirmed.filter((r) => r.side === side);
                return team.length > 0 ? (
                  <Roster
                    key={side}
                    title={t("versus.teamCount", {
                      team: side ? versus[side - 1] : t("versus.noTeam"),
                      count: team.filter((r) => r.attended).length,
                    })}
                    rows={team}
                    empty=""
                    backHere={backHere}
                  />
                ) : null;
              })
            ) : (
              <Roster
                title={t("session.playing", { count: playing.length })}
                rows={confirmed}
                empty={t("session.roster.empty")}
                backHere={backHere}
              />
            )}
            {waiting.length > 0 ? (
              <Roster
                title={t("session.waitlist", { count: waiting.length })}
                rows={waiting}
                empty=""
                backHere={backHere}
                showPosition
              />
            ) : null}

            {/*
              The primary action follows the lifecycle: set up, then end. Once
              a session is under way "Run the session" reads like it hasn't
              started, so the play console moves to a secondary link and the
              headline action becomes the one that's actually left to do.
            */}
            {organizer || canCopy ? (
              <div className="mt-4 flex flex-col gap-2">
                {session.status === "open" ? (
                  <>
                    <Link href={`${base}/play?from=${encodeURIComponent(backHere)}`} className="btn-accent block text-center">
                      {t("session.setUpAndStart")}
                    </Link>
                    <Link href={`${base}/edit?from=${encodeURIComponent(backHere)}`} className="btn-ghost block text-center">
                      {t("session.editDetails")}
                    </Link>
                  </>
                ) : session.status === "live" ? (
                  <>
                    <EndSessionButton
                      sessionId={id}
                      unscored={unscored}
                      className="w-full"
                    />
                    <Link href={`${base}/play?from=${encodeURIComponent(backHere)}`} className="btn-ghost block text-center">
                      {t("session.manageMatches")}
                    </Link>
                  </>
                ) : (
                  <>
                    {/*
                      A finished session's most useful next step is running it
                      again. This only fills in the create form; nothing exists
                      until the organizer checks the new date and presses Create.
                    */}
                    {canCopy ? (
                      <>
                        <Link
                          href={`/sessions/new?copy=${id}&from=${encodeURIComponent(backHere)}`}
                          className="btn-accent block text-center"
                        >
                          {t("session.copyAsNew")}
                        </Link>
                        {/* Same setup plus everyone signed up, and any teams or pairs. */}
                        <Link
                          href={`/sessions/new?copy=${id}&players=1&from=${encodeURIComponent(backHere)}`}
                          className="btn-ghost block text-center"
                        >
                          {t("session.copyWithPlayers")}
                        </Link>
                      </>
                    ) : null}
                    {organizer ? (
                      <Link href={`${base}/play?from=${encodeURIComponent(backHere)}`} className="btn-ghost block text-center">
                        {t("session.manage")}
                      </Link>
                    ) : null}
                  </>
                )}
                {/* Somewhere to try things out, so that nobody does it on the real one. */}
                {session.status !== "closed" ? (
                  <Link href={`/sessions/new?copy=${id}&players=1&from=${encodeURIComponent(backHere)}`} className="btn-ghost block text-center">
                    {t("session.testCopy")}
                  </Link>
                ) : null}
              </div>
            ) : null}

            {organizer ? <DeleteSessionButton sessionId={id} /> : null}
          </>
        )}
      </main>
    </>
  );
}

function InfoRow({
  icon,
  label,
  children,
}: {
  icon: string;
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex items-start gap-2.5">
      <span className="w-5 shrink-0 text-center text-xs leading-6 opacity-60">{icon}</span>
      <dt className="w-20 shrink-0 leading-6 text-[var(--muted)]">{label}</dt>
      <dd className="min-w-0 flex-1 leading-6">{children}</dd>
    </div>
  );
}

interface Row {
  playerId: string;
  username: string;
  waitlistPos: number | null;
  rating: number | null;
  provisional: boolean | null;
  attended?: boolean;
}

function Roster({
  title,
  rows,
  empty,
  backHere,
  showPosition = false,
}: {
  title: string;
  rows: Row[];
  empty: string;
  backHere: string;
  showPosition?: boolean;
}) {
  return (
    <section className="card-tight mt-3 overflow-hidden">
      <h2 className="border-b border-[var(--border)] px-4 py-3 text-sm text-[var(--muted)]">
        {title}
      </h2>
      {rows.length === 0 ? (
        <p className="px-4 py-4 text-sm text-[var(--muted)]">{empty}</p>
      ) : (
        <ul>
          {rows.map((r) => (
            <li
              key={r.playerId}
              className="flex items-center gap-3 border-b border-[var(--border)] px-4 py-3 last:border-0"
            >
              {showPosition ? (
                <span className="w-5 shrink-0 text-sm text-[var(--muted)] tabular-nums">
                  {r.waitlistPos}
                </span>
              ) : null}
              <Link
                href={`/p/${r.username}?from=${encodeURIComponent(backHere)}`}
                className={`min-w-0 flex-1 truncate font-medium ${
                  r.attended === false ? "text-[var(--muted)] line-through" : ""
                }`}
              >
                {r.username}
              </Link>
              <span className="shrink-0 font-mono text-sm tabular-nums text-[var(--muted)]">
                {r.rating === null ? "—" : r.rating.toFixed(3)}
                {r.provisional ? "?" : ""}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
