"use server";

import { and, asc, desc, eq, isNotNull, ne, or } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { Actor } from "@/lib/auth/policy";
import type { FormState } from "@/lib/auth/types";
import { getDb } from "@/lib/db";
import { auditLog, matches, mlpTies, rounds, sessions } from "@/lib/db/schema";
import { createAllRounds, createNextRound, getAttending } from "@/lib/matchmaking/service";
import { requireLogin } from "@/lib/auth/permissions";
import { canOrganizeSession, canScoreMatch, canVoidMatch, PermissionError } from "@/lib/auth/policy";
import { finals, semiFinals, teamStandings, type PlayedMatch } from "./medal";
import { checkManualRound } from "./manual-round";
import { requireOrganizer, requireScorer } from "./guards";
import { syncPairGames } from "./pair-draw";
import { getT } from "@/lib/i18n/server";
import { Refusal } from "@/lib/refusal";
import { inTransaction, lockSession } from "@/lib/db/transaction";
import { guardMlpResultChange } from "@/lib/mlp/guards";
import { guardSwissResultChange } from "@/lib/swiss/guards";
import { recomputeAll } from "@/lib/rating/service";

/**
 * Begin play.
 *
 * Explicit, rather than inferred from the first round being generated. Building
 * a schedule ahead of time used to flip a session to "Playing" days before
 * anyone turned up, and it silently locked nothing — so details stayed editable
 * while the night was supposedly underway.
 *
 * Starting is the line: before it the details can change, after it they can't.
 */
export async function startSessionAction(sessionId: string): Promise<void> {
  await requireOrganizer(sessionId);

  await getDb()
    .update(sessions)
    .set({ status: "live" })
    .where(and(eq(sessions.id, sessionId), eq(sessions.status, "open")));

  revalidatePath(`/s/${sessionId}/play`);
  revalidatePath(`/s/${sessionId}`);
  revalidatePath("/");
}

/**
 * Back to setup — only while no game has a result.
 *
 * Tapping Start a day early shouldn't be permanent. Neither should a draw made
 * before the teams or the courts were right: this used to refuse as soon as any
 * round existed, which left deleting the whole session as the only way back —
 * and for Mini MLP, whose teams lock with the draw, no way to fix a team at all.
 *
 * So the unplayed draw is thrown away with it. What decides is a *result*: a
 * score, or a void (voiding records that a game happened). A score entered by
 * mistake can be cleared first — the organizer enters 0–0 on it. Players, Mini
 * MLP teams and lineups, and fixed pairs are all kept; only the matches go.
 */
export async function reopenSessionAction(sessionId: string): Promise<void> {
  const t = await getT();
  const { me } = await requireOrganizer(sessionId);

  await inTransaction(async (db) => {
    // Serializes with score entry, which takes the same lock, so a score saved
    // at the same moment either lands first and blocks this, or finds no match.
    await lockSession(db, sessionId);
    const [session] = await db
      .select({ status: sessions.status })
      .from(sessions)
      .where(eq(sessions.id, sessionId));
    if (session?.status !== "live") return;

    const played = await db
      .select({ id: matches.id })
      .from(matches)
      .where(and(eq(matches.sessionId, sessionId), or(
        ne(matches.status, "scheduled"), isNotNull(matches.scoreA), isNotNull(matches.scoreB),
      )))
      .limit(1);
    if (played.length > 0) throw new Refusal(t("err.resultsExist"));

    const drawn = await db
      .select({ id: matches.id })
      .from(matches)
      .where(eq(matches.sessionId, sessionId));

    // Matches before rounds: `matches.round_id` is ON DELETE SET NULL, so the
    // rounds alone would leave orphaned games behind.
    await db.delete(matches).where(eq(matches.sessionId, sessionId));
    await db.delete(mlpTies).where(eq(mlpTies.sessionId, sessionId));
    await db.delete(rounds).where(eq(rounds.sessionId, sessionId));
    await db
      .update(sessions)
      .set({ status: "open" })
      .where(and(eq(sessions.id, sessionId), eq(sessions.status, "live")));

    if (drawn.length > 0) {
      await db.insert(auditLog).values({
        actorId: me.id,
        action: "session.back_to_setup",
        targetType: "session",
        targetId: sessionId,
        detail: JSON.stringify({ discardedMatches: drawn.length }),
      });
    }
  });

  revalidatePath(`/s/${sessionId}/play`);
  revalidatePath(`/s/${sessionId}`);
  revalidatePath("/");
}

/** Matches only exist once play has started. */
async function requireLive(sessionId: string): Promise<void> {
  const t = await getT();
  const found = await getDb()
    .select({ status: sessions.status, format: sessions.format })
    .from(sessions)
    .where(eq(sessions.id, sessionId))
    .limit(1);

  if (found[0]?.format === "mlp") throw new Refusal(t("mlp.error.managed"));
  // Swiss rounds are drawn from results, by the Swiss controls only.
  if (found[0]?.format === "swiss") throw new Refusal(t("swiss.error.managed"));
  // With fixed pairs on two teams, the pairs decide which games there are.
  if (found[0]?.format === "versus_pairs") throw new Refusal(t("pairs.managed"));
  if (found[0]?.status !== "live") {
    throw new Refusal(t("err.startFirst"));
  }
}

export async function generateRoundAction(sessionId: string): Promise<void> {
  await requireOrganizer(sessionId);
  await requireLive(sessionId);
  await createNextRound(sessionId);

  revalidatePath(`/s/${sessionId}/play`);
  revalidatePath(`/s/${sessionId}`);
}

/** Hard cap; beyond this a "session" is really several nights. */
const MAX_ROUNDS = 20;

/**
 * Build the whole night's schedule in one go.
 *
 * Generating round by round meant the organizer had to be on their phone
 * between every game, and nobody could see who they were playing later.
 */
export async function generateAllRoundsAction(
  sessionId: string,
  roundCount: number,
): Promise<void> {
  await requireOrganizer(sessionId);
  await requireLive(sessionId);

  const wanted = Math.max(1, Math.min(MAX_ROUNDS, Math.floor(roundCount)));
  await createAllRounds(sessionId, wanted);

  revalidatePath(`/s/${sessionId}/play`);
  revalidatePath(`/s/${sessionId}`);
}

/**
 * Team vs team with fixed pairs: every game between the pairs that are complete.
 * From here on the games follow the pairs by themselves (see `syncPairGames`).
 */
export async function createPairGamesAction(sessionId: string): Promise<void> {
  await requireOrganizer(sessionId);
  const t = await getT();
  await inTransaction(async (db) => {
    await lockSession(db, sessionId);
    const [session] = await db
      .select({ status: sessions.status, format: sessions.format })
      .from(sessions)
      .where(eq(sessions.id, sessionId));
    if (session?.format !== "versus_pairs") throw new Refusal(t("err.actionFailed"));
    if (session.status !== "live") throw new Refusal(t("err.startFirst"));
    if ((await syncPairGames(db, sessionId)) === 0) throw new Refusal(t("pairs.needBoth"));
  });

  revalidatePath(`/s/${sessionId}/play`);
  revalidatePath(`/s/${sessionId}`);
}

/**
 * End a session.
 *
 * A named action rather than a generic status setter, so the intent is explicit
 * at the call site and the audit log records who ended a night and when —
 * useful when someone asks why a match can no longer be scored.
 */
export async function endSessionAction(sessionId: string): Promise<void> {
  const { me } = await requireOrganizer(sessionId);
  const db = getDb();

  await db
    .update(sessions)
    .set({ status: "closed" })
    .where(and(eq(sessions.id, sessionId), ne(sessions.status, "closed")));

  await db.insert(auditLog).values({
    actorId: me.id,
    action: "session.end",
    targetType: "session",
    targetId: sessionId,
  });

  revalidatePath(`/s/${sessionId}`);
  revalidatePath(`/s/${sessionId}/play`);
  revalidatePath("/");
}

/**
 * Delete a session and everything under it.
 *
 * An admin may delete sessions they created; the super admin may delete any.
 * Scoping it this way means one organizer can't wipe another's night, while the
 * owner still has a way to clean up.
 *
 * Matches cascade, so any ratings they moved have to be rebuilt — the recompute
 * puts every player back where they'd be if the session had never happened.
 */
export async function deleteSessionAction(sessionId: string): Promise<void> {
  const { me } = await requireOrganizer(sessionId);
  const db = getDb();

  // Ownership is already settled by requireOrganizer; all we still need is
  // whether deleting this session has to roll ratings back.
  const found = await db
    .select({
      rated: sessions.rated,
      title: sessions.title,
      startsAt: sessions.startsAt,
      format: sessions.format,
      status: sessions.status,
    })
    .from(sessions)
    .where(eq(sessions.id, sessionId))
    .limit(1);

  const session = found[0];
  if (!session) return;

  /*
   * Recorded before the delete, because afterwards there is nothing to read.
   * The log used to hold only the id of a session that no longer exists, so a
   * deletion could be counted but never explained. The super admin sees these
   * on the admin screen; nobody else does.
   */
  const played = await db
    .select({ id: matches.id })
    .from(matches)
    .where(and(eq(matches.sessionId, sessionId), eq(matches.status, "completed")));

  await db.delete(sessions).where(eq(sessions.id, sessionId));

  await db.insert(auditLog).values({
    actorId: me.id,
    action: "session.delete",
    targetType: "session",
    targetId: sessionId,
    detail: JSON.stringify({
      title: session.title,
      startsAt: session.startsAt.toISOString(),
      format: session.format,
      status: session.status,
      played: played.length,
    }),
  });

  if (session.rated) await recomputeAll();

  revalidatePath("/sessions");
  revalidatePath("/leaderboard");
  revalidatePath("/");
  redirect("/sessions");
}

/** Throw away a round that hasn't been played — regenerating is one tap. */
export async function discardRoundAction(sessionId: string, roundId: string): Promise<void> {
  const t = await getT();
  await requireOrganizer(sessionId);
  await inTransaction(async db=>{
    await lockSession(db,sessionId);
    const [session]=await db.select().from(sessions).where(eq(sessions.id,sessionId));
    if(session?.format==="mlp") throw new Refusal(t("mlp.error.managed"));
    if(session?.format==="versus_pairs") throw new Refusal(t("pairs.managed"));
    // A finished night is a record; its last round is not a draft to redo.
    if(session?.status!=="live") throw new Refusal(t("err.sessionClosed"));
    const [last]=await db.select().from(rounds).where(eq(rounds.sessionId,sessionId)).orderBy(desc(rounds.index)).limit(1);
    if(!last || last.id!==roundId) throw new Refusal(t("err.roundScored"));
    const settled=await db.select({id:matches.id}).from(matches).where(and(eq(matches.roundId,roundId),ne(matches.status,"scheduled"))).limit(1);
    if(settled.length) throw new Refusal(t("err.roundScored"));
    await db.delete(matches).where(and(eq(matches.sessionId,sessionId),eq(matches.roundId,roundId)));
    await db.delete(rounds).where(and(eq(rounds.sessionId,sessionId),eq(rounds.id,roundId)));
  });

  revalidatePath(`/s/${sessionId}/play`);
}

/**
 * Throw away the unplayed schedule and build a new one.
 *
 * The case this exists for: ten people, all the matchups made, and an eleventh
 * walks in. Until now that was a dead end — the draw was fixed, and the only
 * way out was deleting the session and starting the night again.
 *
 * **Rounds that have been played are never touched.** A round is settled once
 * any of its matches has a score or has been voided, and settled rounds are
 * kept exactly as they are; only rounds nobody has played yet are discarded and
 * replaced. Which is the whole reason this is safe to offer mid-session rather
 * than only before the first serve.
 *
 * Two paths, because they are genuinely different problems:
 *
 * - **Nothing played yet** — the common case, an arrival at the start of the
 *   night. Everything is discarded and the whole-session planner runs from a
 *   clean slate, so the draw keeps what its format promises.
 * - **Some rounds played** — the rest is drawn on top of them: the partners,
 *   opponents, games and rests they used all count. The regular round robin,
 *   "partner once, face twice" and team vs team solve what is left together;
 *   other formats go a round at a time.
 */
export async function rebuildMatchupsAction(
  sessionId: string,
  roundCount: number,
): Promise<void> {
  await requireOrganizer(sessionId);
  await requireLive(sessionId);

  const db = getDb();
  const wanted = Math.max(1, Math.min(MAX_ROUNDS, Math.floor(roundCount)));

  // Once the bracket is drawn the schedule is finished. New round-robin rounds
  // would be appended *after* the final, which is not a thing that can happen.
  const bracket = await db
    .select({ id: rounds.id })
    .from(rounds)
    .where(and(eq(rounds.sessionId, sessionId), ne(rounds.stage, "robin")))
    .limit(1);

  if (bracket.length > 0) throw new Refusal((await getT())("err.rebuildAfterMedal"));

  const roundRows = await db
    .select({ id: rounds.id })
    .from(rounds)
    .where(eq(rounds.sessionId, sessionId))
    .orderBy(asc(rounds.index));

  // Settled means "has a result of any kind", so a voided match protects its
  // round too — voiding records something that happened, it is not an eraser.
  const settledRows = roundRows.length
    ? await db
        .select({ roundId: matches.roundId })
        .from(matches)
        .where(and(eq(matches.sessionId, sessionId), ne(matches.status, "scheduled")))
    : [];

  const settled = new Set(settledRows.map((r) => r.roundId));
  const unplayed = roundRows.filter((r) => !settled.has(r.id)).map((r) => r.id);

  // Replaced rather than deleted here, so a rebuild that is refused leaves the
  // night with the rounds it had.
  await createAllRounds(sessionId, wanted, unplayed);

  revalidatePath(`/s/${sessionId}/play`);
  revalidatePath(`/s/${sessionId}`);
}

/** Scored matches of one stage, in bracket order. */
async function playedMatches(
  sessionId: string,
  stage: "robin" | "semifinal",
): Promise<PlayedMatch[]> {
  const rows = await getDb()
    .select({
      a1: matches.a1,
      a2: matches.a2,
      b1: matches.b1,
      b2: matches.b2,
      scoreA: matches.scoreA,
      scoreB: matches.scoreB,
    })
    .from(matches)
    .innerJoin(rounds, eq(rounds.id, matches.roundId))
    .where(
      and(
        eq(matches.sessionId, sessionId),
        eq(matches.status, "completed"),
        eq(rounds.stage, stage),
      ),
    )
    .orderBy(asc(rounds.index), asc(matches.courtNo));

  return rows
    .filter((r) => r.scoreA !== null && r.scoreB !== null)
    .map((r) => ({
      a1: r.a1,
      a2: r.a2,
      b1: r.b1,
      b2: r.b2,
      scoreA: r.scoreA as number,
      scoreB: r.scoreB as number,
    }));
}

/** Append a round whose pairings are already decided. */
async function appendRound(
  sessionId: string,
  stage: "robin" | "semifinal" | "final",
  pairings: Array<[string, string, string, string]>,
): Promise<void> {
  const db = getDb();

  const last = await db
    .select({ index: rounds.index })
    .from(rounds)
    .where(eq(rounds.sessionId, sessionId))
    .orderBy(desc(rounds.index))
    .limit(1);

  const inserted = await db
    .insert(rounds)
    .values({ sessionId, index: (last[0]?.index ?? 0) + 1, state: "active", stage })
    .returning({ id: rounds.id });

  await db.insert(matches).values(
    pairings.map(([a1, a2, b1, b2], court) => ({
      sessionId,
      roundId: inserted[0].id,
      courtNo: court + 1,
      a1,
      a2,
      b1,
      b2,
      status: "scheduled" as const,
    })),
  );

  revalidatePath(`/s/${sessionId}/play`);
  revalidatePath(`/s/${sessionId}`);
}

/**
 * A round the organizer built by hand.
 *
 * "Add another round" draws at random, which is right almost always and wrong
 * exactly when somebody has a plan: after six rounds of fixed partners, put the
 * first team against the second and the third against the fourth. That is a
 * round robin ending in a placement round, and no amount of shuffling produces
 * it.
 *
 * Available in **every** format and at any point in a live session — before the
 * scheduled rounds are finished as much as after. It does not replace the random
 * draw or the fixed-partner medal round (§4.7); it sits alongside both.
 *
 * Recorded as an ordinary `robin` round, because that is what it is: four people
 * on a court whose result counts exactly like any other. In particular it stays
 * eligible to seed a medal round, and does not itself block one.
 *
 * **Everything here is untrusted.** The client says *which* players, and nothing
 * else — the roster it is checked against is re-read from the database under the
 * caller's own session, never taken from the request.
 */
export async function createManualRoundAction(
  sessionId: string,
  pairings: Array<[string, string, string, string]>,
): Promise<void> {
  const t = await getT();
  await requireOrganizer(sessionId);
  await requireLive(sessionId);

  const db = getDb();

  const found = await db
    .select({ courtCount: sessions.courtCount, format: sessions.format })
    .from(sessions)
    .where(eq(sessions.id, sessionId))
    .limit(1);

  if (!found[0]) throw new Refusal(t("err.sessionGone"));

  /*
   * The roster comes from the database, never from the request. A well-formed
   * list of four ids can still name somebody who never signed up, was marked
   * out, or belongs to another session entirely — which is precisely what a
   * shape check cannot catch.
   */
  const attending = await getAttending(sessionId);
  const checked = checkManualRound(
    pairings,
    found[0].courtCount,
    new Set(attending.map((p) => p.id)),
    found[0].format === "versus" ? new Map(attending.map((p) => [p.id, p.side])) : undefined,
  );
  if (!checked.ok) throw new Refusal(t(checked.error, checked.values));

  await appendRound(sessionId, "robin", checked.pairings);
}

/**
 * Semi-finals: first seed against fourth, second against third.
 *
 * Fixed partners only. It is the one format where a team survives the whole
 * night, and a bracket between teams that dissolve after every round would mean
 * nothing.
 *
 * Refuses while any match is still unscored. Seeding off a partial table would
 * rank teams on how many games they had got round to playing.
 */
export async function addMedalRoundAction(sessionId: string): Promise<void> {
  const t = await getT();
  await requireOrganizer(sessionId);
  await requireLive(sessionId);
  const db = getDb();

  const found = await db
    .select({ format: sessions.format })
    .from(sessions)
    .where(eq(sessions.id, sessionId))
    .limit(1);

  if (found[0]?.format !== "fixed") throw new Refusal(t("err.medalFixedOnly"));

  const unscored = await db
    .select({ id: matches.id })
    .from(matches)
    .where(and(eq(matches.sessionId, sessionId), eq(matches.status, "scheduled")))
    .limit(1);

  if (unscored.length > 0) throw new Refusal(t("err.medalNeedsAllScores"));

  const existing = await db
    .select({ id: rounds.id })
    .from(rounds)
    .where(and(eq(rounds.sessionId, sessionId), ne(rounds.stage, "robin")))
    .limit(1);

  if (existing.length > 0) throw new Refusal(t("err.medalExists"));

  const bracket = semiFinals(teamStandings(await playedMatches(sessionId, "robin")));
  if (!bracket) throw new Refusal(t("err.medalNeedsFourTeams"));

  await appendRound(sessionId, "semifinal", bracket);
}

/**
 * A medal round the organizer drew themselves.
 *
 * The automatic bracket seeds 1v4 and 2v3 off the table, which is the right
 * default and not always what the night calls for — a seeding can be unfair to a
 * team that lost a game to injury, or the group may simply want a different
 * final. This draws whichever two matchups they pick, at either stage.
 *
 * `stage` decides both what is being drawn and what has to be true first, so the
 * gate is the same one the automatic version uses: semi-finals need every match
 * scored, finals need both semi-finals played.
 *
 * Teams must be real fixed pairs. The builder can only offer pairs, but this is
 * a POST endpoint and the format's whole promise is that partners stay together.
 */
export async function createCustomMedalRoundAction(
  sessionId: string,
  stage: "semifinal" | "final",
  pairings: Array<[string, string, string, string]>,
): Promise<void> {
  const t = await getT();
  await requireOrganizer(sessionId);
  await requireLive(sessionId);

  const db = getDb();

  const found = await db
    .select({ format: sessions.format })
    .from(sessions)
    .where(eq(sessions.id, sessionId))
    .limit(1);

  if (found[0]?.format !== "fixed") throw new Refusal(t("err.medalFixedOnly"));

  const bracketRounds = await db
    .select({ stage: rounds.stage })
    .from(rounds)
    .where(and(eq(rounds.sessionId, sessionId), ne(rounds.stage, "robin")));

  if (stage === "semifinal") {
    if (bracketRounds.length > 0) throw new Refusal(t("err.medalExists"));

    const unscored = await db
      .select({ id: matches.id })
      .from(matches)
      .where(and(eq(matches.sessionId, sessionId), eq(matches.status, "scheduled")))
      .limit(1);

    if (unscored.length > 0) throw new Refusal(t("err.medalNeedsAllScores"));
  } else {
    if (bracketRounds.some((r) => r.stage === "final")) throw new Refusal(t("err.finalsExist"));
    if ((await playedMatches(sessionId, "semifinal")).length !== 2) {
      throw new Refusal(t("err.finalsNeedSemis"));
    }
  }

  // Exactly two matches, whichever stage: two semi-finals, or gold and bronze.
  if (!Array.isArray(pairings) || pairings.length !== 2) {
    throw new Refusal(t("err.medalNeedsTwo"));
  }

  const attending = await getAttending(sessionId);
  const present = new Set(attending.map((p) => p.id));
  const partnerOf = new Map(attending.map((p) => [p.id, p.partnerId]));

  const checked = checkManualRound(pairings, 2, present);
  if (!checked.ok) throw new Refusal(t(checked.error, checked.values));

  for (const [a1, a2, b1, b2] of checked.pairings) {
    for (const [x, y] of [
      [a1, a2],
      [b1, b2],
    ]) {
      if (partnerOf.get(x) !== y || partnerOf.get(y) !== x) {
        throw new Refusal(t("err.medalNotAPair"));
      }
    }
  }

  await appendRound(sessionId, stage, checked.pairings);
}

/**
 * The finals: semi-final winners for gold, semi-final losers for bronze.
 *
 * Separate from the semi-finals because it cannot be known until those are
 * played, which is also why the medal round is two rounds and not one bracket
 * generated in a single go.
 */
export async function addFinalsAction(sessionId: string): Promise<void> {
  const t = await getT();
  await requireOrganizer(sessionId);
  await requireLive(sessionId);
  const db = getDb();

  const already = await db
    .select({ id: rounds.id })
    .from(rounds)
    .where(and(eq(rounds.sessionId, sessionId), eq(rounds.stage, "final")))
    .limit(1);

  if (already.length > 0) throw new Refusal(t("err.finalsExist"));

  const semis = await playedMatches(sessionId, "semifinal");
  if (semis.length !== 2) throw new Refusal(t("err.finalsNeedSemis"));

  await appendRound(sessionId, "final", finals([semis[0], semis[1]]));
}

/**
 * Record a score.
 *
 * Anyone who played in the match can submit it, with no confirmation step —
 * pending-confirmation queues just rot in a small trusted group. Admins can fix
 * anything afterwards, and because ratings are always recomputed from the match
 * history, a correction is never more expensive than the original entry.
 */
export async function saveScoreAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const t = await getT();
  const matchId = String(formData.get("matchId") ?? "");
  const scoreA = Number(String(formData.get("scoreA") ?? ""));
  const scoreB = Number(String(formData.get("scoreB") ?? ""));

  // Who may score depends on the match *and* the state of its session, so the
  // guard resolves both. Returned as a form error rather than a throw, since
  // this one is reachable from a form a player is looking at.
  let me: Actor;
  let sessionId: string | null;
  try {
    ({ me, sessionId } = await requireScorer(matchId));
  } catch (error) {
    return { error: error instanceof Error ? error.message : t("err.notAuthorized") };
  }

  if (!Number.isInteger(scoreA) || !Number.isInteger(scoreB) || scoreA < 0 || scoreB < 0) {
    return { error: t("schedule.error.whole") };
  }
  /*
   * 0–0 is never a result, so the organizer uses it to take one back: the match
   * returns to unplayed. That is what lets a score entered by mistake be undone
   * without a void — and what lets Back to setup run once nothing is scored.
   */
  const clearing = scoreA === 0 && scoreB === 0;
  if (scoreA === scoreB && !clearing) return { error: t("schedule.error.tie") };
  if (scoreA > 99 || scoreB > 99) return { error: t("schedule.error.range") };

  try {
    await inTransaction(async tx=>{
      await lockSession(tx,sessionId ?? matchId);
      const [previous]=await tx.select().from(matches).where(eq(matches.id,matchId));
      if(!previous) throw new Refusal(t("err.matchGone"));
      const [scope]=sessionId ? await tx.select().from(sessions).where(eq(sessions.id,sessionId)) : [];
      if(!canScoreMatch(me,scope ?? {createdBy:null,status:"open"},[previous.a1,previous.a2,previous.b1,previous.b2].includes(me.id))) {
        throw new Refusal(t("schedule.error.closed"));
      }
      // Score entry cannot undo a void, even for an organizer. Use Restore.
      if(previous.status==="void") throw new Refusal(t("err.scoreVoided"));
      if(clearing) {
        if(!scope || !canOrganizeSession(me,scope)) throw new Refusal(t("schedule.error.tie"));
        if(previous.status!=="completed") return;
        await guardMlpResultChange(tx,previous);
      await guardSwissResultChange(tx,previous);
        await tx.update(matches).set({scoreA:null,scoreB:null,status:"scheduled",enteredBy:null,editedAt:null})
          .where(eq(matches.id,matchId));
        // Unplayed again, so with fixed pairs it is whoever is in the pair now. After the
        // end nobody can be moved any more, and it stays with the four who played it.
        if(scope.format==="versus_pairs" && scope.status==="live") await syncPairGames(tx,scope.id);
        // The row forgets the score; the log keeps what it was and who cleared it.
        await tx.insert(auditLog).values({actorId:me.id,action:"match.clear",targetType:"match",targetId:matchId,
          detail:JSON.stringify({scoreA:previous.scoreA,scoreB:previous.scoreB})});
        return;
      }
      const changed=previous.status!=="completed" || previous.scoreA!==scoreA || previous.scoreB!==scoreB;
      if(!changed) return;
      await guardMlpResultChange(tx,previous);
      await guardSwissResultChange(tx,previous);
      await tx.update(matches).set({scoreA,scoreB,status:"completed",enteredBy:me.id,
        ...(previous.status==="completed"?{editedAt:new Date()}:{})}).where(eq(matches.id,matchId));
    });
  } catch(error) { return {error:error instanceof Error?error.message:t("err.notAuthorized")}; }

  await recomputeIfRated(sessionId);

  revalidatePath(`/s/${sessionId}/play`);
  revalidatePath(`/s/${sessionId}`);
  revalidatePath("/");
  return {};
}

/**
 * Take a match out of the record, or put it back.
 *
 * One function for both directions because they are the same decision made
 * twice, and splitting them is how the two ends up with different permissions.
 *
 * Nothing is deleted: the score stays on the row and only `status` moves, so a
 * void is always reversible and the history stays auditable (§7). The recompute
 * skips anything that isn't `completed`, which is what actually removes it from
 * everyone's rating.
 */
async function setMatchVoided(matchId: string, voided: boolean): Promise<void> {
  const t = await getT();
  const me = await requireLogin();
  if (!canVoidMatch(me)) throw new PermissionError(t("err.voidNeedsOwner"));

  const db = getDb();
  const found = await db
    .select({ sessionId: matches.sessionId })
    .from(matches)
    .where(eq(matches.id, matchId))
    .limit(1);
  if (!found[0]) throw new Refusal(t("err.matchGone"));

  await inTransaction(async tx=>{
    await lockSession(tx,found[0].sessionId ?? matchId);
    const [previous]=await tx.select().from(matches).where(eq(matches.id,matchId));
    if(!previous) throw new Refusal(t("err.matchGone"));
    if(previous.status===(voided?"void":"completed")) return;
    if(previous.scoreA===null || previous.scoreB===null) throw new Refusal(t("err.roundScored"));
    await guardMlpResultChange(tx,previous);
    await guardSwissResultChange(tx,previous);
    await tx.update(matches).set({status:voided?"void":"completed",editedAt:new Date()}).where(eq(matches.id,matchId));
    await tx.insert(auditLog).values({actorId:me.id,action:voided?"match.void":"match.restore",targetType:"match",targetId:matchId});
  });

  const sessionId = found[0].sessionId;
  if (sessionId) {
    await recomputeIfRated(sessionId);
    revalidatePath(`/s/${sessionId}/play`);
    revalidatePath(`/s/${sessionId}`);
  }
  revalidatePath("/");
}

export async function voidMatchAction(matchId: string): Promise<void> {
  await setMatchVoided(matchId, true);
}

/** Put a voided match back into the record, score and all. */
export async function restoreMatchAction(matchId: string): Promise<void> {
  await setMatchVoided(matchId, false);
}

/** Unrated sessions still record matches; they just don't move anyone's number. */
async function recomputeIfRated(sessionId: string | null): Promise<void> {
  if (!sessionId) return;

  const found = await getDb()
    .select({ rated: sessions.rated })
    .from(sessions)
    .where(eq(sessions.id, sessionId))
    .limit(1);

  if (!found[0]?.rated) return;

  await recomputeAll();

  /*
   * A recompute rebuilds *every* player's rating, so every screen that shows
   * one is now stale — not just the session it came from.
   *
   * Tied to the recompute rather than listed at each call site: saving a score
   * used to refresh the session page and leave the rankings showing last
   * night's numbers until somebody ended the session. Anything that rebuilds
   * ratings has to invalidate the same set, and the only way to keep that true
   * is for it to be one thing.
   */
  revalidatePath("/leaderboard");
  revalidatePath("/p/[username]", "page");
  revalidatePath("/p/[username]/record", "page");
  revalidatePath("/me");
  revalidatePath("/admin");
}
