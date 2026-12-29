"use server";

import { and, eq, inArray, isNotNull, or, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAdmin, requireLogin } from "@/lib/auth/permissions";
import { canSeeSession, canCreatePrivateSession } from "@/lib/auth/policy";
import type { FormState } from "@/lib/auth/types";
import { getDb } from "@/lib/db";
import { matches, mlpTeams, players, rounds, sessions, signups } from "@/lib/db/schema";
import { requireOrganizer } from "./guards";
import { getT } from "@/lib/i18n/server";
import { Refusal } from "@/lib/refusal";
import { validMlpConfig } from "@/lib/mlp/rules";
import { validSwissConfig } from "@/lib/swiss/engine";

import { inTransaction, lockSession, type Transaction } from "@/lib/db/transaction";
import { requireMutableRoster } from "@/lib/mlp/guards";
import { detach, occupiedPlaces, promote, resequence } from "./roster";
import {
  OFFERED_FORMATS,
  pairsCarryOver,
  seatsCarryOver,
  teamsCarryOver,
  type OfferedFormat,
} from "./copy";
import { loadCopySource } from "./copy-source";
import { courtProblem, courtsFrom } from "./courts";
import { groupPairsFrom, isSeat, playersIn, type Seat } from "./lineup";
import { syncPairGames } from "./pair-draw";
import { isTeamEvent, sidesFrom, teamNamesFrom, teamNamesProblem } from "./versus";
import type { Side } from "@/lib/matchmaking/generator";

const str = (fd: FormData, key: string) => String(fd.get(key) ?? "").trim();
const num = (fd: FormData, key: string) => Number(str(fd, key));

/** Server-side caps; the form mirrors these but is not what enforces them. */
import { maxCourtsFor, PLAYERS_PER_COURT } from "./limits";

export async function createSessionAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const me = await requireAdmin();
  const t = await getT();

  const title = str(formData, "title");
  if (!title || title.length > 80) {
    return { error: t("err.titleRequired"), field: "title" };
  }

  // The client converts the datetime-local value to a UTC ISO string before
  // submitting, because the server has no idea what timezone the phone is in.
  const startsAt = new Date(str(formData, "startsAt"));
  if (Number.isNaN(startsAt.getTime())) {
    return { error: t("err.pickDateTime"), field: "startsAtLocal" };
  }

  const format = str(formData, "format") as OfferedFormat;
  if (!OFFERED_FORMATS.includes(format)) return { error: t("err.pickFormat"), field: "format" };
  const courtNames = courtsFrom(formData);
  const problem = courtProblem(courtNames, maxCourtsFor(format));
  if (problem) return { error: t(...problem), field: "courtNames" };

  // Fixed pairs on two teams: how many can play follows from the pairs.
  const groupPairs = format === "versus_pairs" ? groupPairsFrom(formData) : null;
  if (format === "versus_pairs" && !groupPairs) return { error: t("err.groupPairs"), field: "groupPairs" };

  const courtCount = courtNames.length;
  const seatCap = courtCount * PLAYERS_PER_COURT;
  const maxPlayers = groupPairs ? playersIn(groupPairs) : num(formData, "maxPlayers");

  if (!groupPairs && (!Number.isInteger(maxPlayers) || maxPlayers < 4 || maxPlayers > seatCap)) {
    return {
      error: t.plural("err.maxPlayersRange", courtCount, {
        cap: seatCap,
        courts: courtCount,
      }),
      field: "maxPlayers",
    };
  }

  if (format === "mlp" && !validMlpConfig(courtCount,maxPlayers)) return { error: t("mlp.error.setup") };
  if (format === "swiss" && !validSwissConfig(courtCount,maxPlayers)) return { error: t("swiss.error.setup") };

  const teamNames = isTeamEvent(format) ? teamNamesFrom(formData) : null;
  const badNames = teamNames && teamNamesProblem(teamNames);
  if (badNames) return { error: t(...badNames), field: "teamNames" };
  const sides = format === "versus" ? sidesFrom(formData) : new Map<string, Side>();

  /*
   * Players the organizer picked up front are marked in, not merely invited.
   * For a standing group the organizer already knows who's coming, and making
   * twelve people each tap "I'm in" to confirm what's already true is friction
   * for its own sake. Anyone can still opt out themselves from the session page.
   * Deduplicated, since one id twice would break the insert.
   */
  const invited = [...new Set(formData.getAll("invite").map((v) => String(v)).filter(Boolean))]
    .slice(0, 64);
  // The form only offers real players, but this is a public endpoint: an id
  // that isn't one would otherwise fail inside the insert as a bare 500.
  if (invited.length > 0) {
    const known = await getDb()
      .select({ id: players.id })
      .from(players)
      .where(and(inArray(players.id, invited), eq(players.active, true)));
    if (known.length !== invited.length) return { error: t("err.inviteUnknown") };
  }

  /*
   * Copy with players also brings the old Mini MLP teams, fixed pairs, or who sat
   * where in a team event. They are re-read from the source here — under the same
   * visibility rule the form used — never taken from the browser, and kept only if
   * they still fit the players this session confirms.
   */
  const source = await loadCopySource(me, str(formData, "copyFrom"), true);
  const teams = teamsCarryOver(source?.teams, format, maxPlayers, invited) ? source?.teams ?? [] : [];
  const pairs = pairsCarryOver(source?.pairs, format, maxPlayers, invited);
  const seats = seatsCarryOver(source?.seats, groupPairs, maxPlayers, invited);

  // One transaction, so a copy never lands half made: session, players, teams.
  const sessionId = await inTransaction(async (db) => {
    const [inserted] = await db
      .insert(sessions)
      .values({
        title,
        location: str(formData, "location") || null,
        startsAt,
        courtNames,
        courtCount,
        maxPlayers,
        format,
        mlpRandomMixed: format==="mlp" && formData.get("mlpRandomMixed")==="true",
        teamNames,
        groupPairs,
        rated: formData.get("rated") !== null,
        /*
         * Checked server-side, not merely hidden in the form. The checkbox is
         * absent for everyone below super admin, but a hidden field is a
         * suggestion — anyone can post one.
         */
        isPrivate:
          formData.get("isPrivate") !== null && canCreatePrivateSession(me),
        notes: str(formData, "notes") || null,
        status: "open",
        createdBy: me.id,
      })
      .returning({ id: sessions.id });
    const id = inserted.id;

    if (invited.length > 0) {
      await db.insert(signups).values(
        invited.map((playerId, i) => ({
          sessionId: id,
          playerId,
          // Beyond capacity they queue, exactly as a self-RSVP would.
          state: (i < maxPlayers ? "in" : "waitlist") as "in" | "waitlist",
          waitlistPos: i < maxPlayers ? null : i - maxPlayers + 1,
          addedByOrganizer: true,
          side: seats[playerId]?.side ?? sides.get(playerId) ?? null,
          groupNo: seats[playerId]?.group ?? null,
          seatNo: seats[playerId]?.seat ?? null,
        })),
      );
    }

    if (teams.length > 0) {
      await db.insert(mlpTeams).values(teams.map((team, i) => ({ sessionId: id, slot: i + 1, ...team })));
    }
    for (const [a, b] of pairs) {
      await db.update(signups).set({ partnerId: b }).where(and(eq(signups.sessionId, id), eq(signups.playerId, a)));
      await db.update(signups).set({ partnerId: a }).where(and(eq(signups.sessionId, id), eq(signups.playerId, b)));
    }
    return id;
  });

  redirect(`/s/${sessionId}`);
}

/**
 * RSVP in or out.
 *
 * The interesting case is two people claiming the last spot at the same
 * moment. The session advisory lock serializes roster writes, then capacity is
 * counted inside the transaction so concurrent requests cannot both claim it.
 */
export async function rsvpAction(sessionId: string, going: boolean): Promise<void> {
  const me=await requireLogin();
  await inTransaction(async db=>{
    await lockSession(db,sessionId);
    const session=await requireMutableRoster(db,sessionId);
    const mine=await db.select().from(signups).where(and(eq(signups.sessionId,sessionId),eq(signups.playerId,me.id)));
    if(!canSeeSession(me,session,mine.length>0)) throw new Refusal((await getT())("err.sessionGone"));
    if(!going) {
      await requireNoPairGames(db,session,me.id);
      await detach(db,sessionId,me.id);
      await db.delete(signups).where(and(eq(signups.sessionId,sessionId),eq(signups.playerId,me.id)));
      await promote(db,sessionId,session.maxPlayers);
    } else {
      await db.execute(sql`insert into ${signups} (session_id,player_id,state)
        select ${sessionId}::uuid,${me.id}::uuid,
        case when ${occupiedPlaces(sessionId)} < ${session.maxPlayers} then 'in'::signup_state else 'waitlist'::signup_state end
        on conflict (session_id,player_id) do nothing`);
    }
    await resequence(db,sessionId);
  });
  refreshRoster(sessionId);
}

function refreshRoster(id:string) {
  revalidatePath(`/s/${id}`); revalidatePath(`/s/${id}/play`); revalidatePath("/");
}

export async function addPlayerAction(sessionId:string,playerId:string):Promise<void> {
  await requireOrganizer(sessionId);
  await inTransaction(async db=>{
    await lockSession(db,sessionId);
    const session=await requireMutableRoster(db,sessionId);
    if(session.format==="mlp") {
      const [{n}]=await db.select({n:sql<number>`count(*)::int`}).from(signups).where(and(
        eq(signups.sessionId,sessionId),eq(signups.state,"in"),eq(signups.attended,true)));
      const [existing]=await db.select().from(signups).where(and(eq(signups.sessionId,sessionId),eq(signups.playerId,playerId)));
      if(n>=session.maxPlayers && !(existing?.state==="in" && existing.attended)) throw new Refusal((await getT())("mlp.error.teams"));
    }
    await db.execute(sql`insert into ${signups} (session_id,player_id,state,waitlist_pos,added_by_organizer,attended)
      values (${sessionId}::uuid,${playerId}::uuid,'in',null,true,true)
      on conflict (session_id,player_id) do update set state='in',waitlist_pos=null,attended=true,added_by_organizer=true`);
    await db.execute(sql`update ${sessions} set max_players=greatest(max_players,${occupiedPlaces(sessionId)}) where id=${sessionId}::uuid`);
    await resequence(db,sessionId);
  });
  refreshRoster(sessionId);
}
export async function removePlayerAction(sessionId:string,playerId:string):Promise<void> {
  await requireOrganizer(sessionId);
  await inTransaction(async db=>{
    await lockSession(db,sessionId);
    const session=await requireMutableRoster(db,sessionId);
    await requireNoPairGames(db,session,playerId);
    await detach(db,sessionId,playerId);
    await db.delete(signups).where(and(eq(signups.sessionId,sessionId),eq(signups.playerId,playerId)));
    await promote(db,sessionId,session.maxPlayers); await resequence(db,sessionId);
  });
  refreshRoster(sessionId);
}
export async function setAttendanceAction(sessionId:string,playerId:string,attended:boolean):Promise<void> {
  await requireOrganizer(sessionId);
  if(typeof attended!=="boolean") throw new Error("Invalid attendance");
  await inTransaction(async db=>{
    await lockSession(db,sessionId);
    const session=await requireMutableRoster(db,sessionId);
    if(attended && session.format==="mlp") {
      const [{n}]=await db.select({n:sql<number>`count(*)::int`}).from(signups).where(and(
        eq(signups.sessionId,sessionId),eq(signups.state,"in"),eq(signups.attended,true)));
      const [existing]=await db.select().from(signups).where(and(eq(signups.sessionId,sessionId),eq(signups.playerId,playerId)));
      if(n>=session.maxPlayers && !existing?.attended) throw new Refusal((await getT())("mlp.error.teams"));
    }
    await db.update(signups).set({attended}).where(and(eq(signups.sessionId,sessionId),eq(signups.playerId,playerId)));
    if(!attended) { await promote(db,sessionId,session.maxPlayers); await resequence(db,sessionId); }
  });
  refreshRoster(sessionId);
}

/** Live edits affect newly generated games; already drawn games keep their players. */
export async function setPartnerAction(sessionId:string,playerId:string,partnerId:string|null):Promise<void> {
  await requireOrganizer(sessionId);
  const t=await getT();
  await inTransaction(async db=>{
    await lockSession(db,sessionId);
    const session=await requireMutableRoster(db,sessionId);
    // Swiss pairs are set the same way; the roster lock above freezes them at round 1.
    if(session.format!=="fixed" && session.format!=="swiss") throw new Refusal(t("err.pairsLocked"));
    const bracket=await db.select().from(rounds).where(and(eq(rounds.sessionId,sessionId),sql`${rounds.stage} <> 'robin'`)).limit(1);
    if(bracket.length) throw new Refusal(t("err.rebuildAfterMedal"));
    const roster=await db.select().from(signups).where(and(eq(signups.sessionId,sessionId),eq(signups.state,"in"),eq(signups.attended,true)));
    if(!roster.some(p=>p.playerId===playerId) || (partnerId && (partnerId===playerId || !roster.some(p=>p.playerId===partnerId)))) {
      throw new Refusal(t("err.medalNotAPair"));
    }
    await detach(db,sessionId,playerId);
    if(partnerId) {
      await detach(db,sessionId,partnerId);
      await db.update(signups).set({partnerId}).where(and(eq(signups.sessionId,sessionId),eq(signups.playerId,playerId)));
      await db.update(signups).set({partnerId:playerId}).where(and(eq(signups.sessionId,sessionId),eq(signups.playerId,partnerId)));
    }
  });
  refreshRoster(sessionId);
}

/**
 * Team vs team: put a player on a team.
 *
 * Refused once a game has them on the other one. Its result counts for that
 * team, so moving them would have them playing against their own score.
 */
export async function setSideAction(sessionId: string, playerId: string, side: Side): Promise<void> {
  await requireOrganizer(sessionId);
  if (side !== 1 && side !== 2) throw new Error("Invalid team");
  const t = await getT();
  await inTransaction(async (db) => {
    await lockSession(db, sessionId);
    const session = await requireMutableRoster(db, sessionId);
    if (session.format !== "versus") throw new Refusal(t("err.actionFailed"));

    const [x, y] = side === 1 ? [matches.b1, matches.b2] : [matches.a1, matches.a2];
    const [against] = await db
      .select({ id: matches.id })
      .from(matches)
      .where(and(eq(matches.sessionId, sessionId), or(eq(x, playerId), eq(y, playerId))))
      .limit(1);
    if (against) throw new Refusal(t("err.teamHasGames"));

    await db
      .update(signups)
      // A seat from when this was a team event with fixed pairs is gone with the move.
      .set({ side, groupNo: null, seatNo: null })
      .where(and(eq(signups.sessionId, sessionId), eq(signups.playerId, playerId)));
  });
  refreshRoster(sessionId);
}

/**
 * With fixed pairs nobody just leaves the draw: their partner would be alone, and
 * the pairs still to meet them would be waiting for nobody. The organizer hands
 * the seat to somebody else instead, and then they are free to go.
 */
async function requireNoPairGames(
  db: Transaction,
  session: typeof sessions.$inferSelect,
  playerId: string,
): Promise<void> {
  if (session.format !== "versus_pairs") return;
  const [game] = await db
    .select({ id: matches.id })
    .from(signups)
    .innerJoin(matches, eq(matches.sessionId, signups.sessionId))
    .where(
      and(
        eq(signups.sessionId, session.id),
        eq(signups.playerId, playerId),
        isNotNull(signups.seatNo),
        or(...[matches.a1, matches.a2, matches.b1, matches.b2].map((c) => eq(c, playerId))),
      ),
    )
    .limit(1);
  if (game) throw new Refusal((await getT())("pairs.hasToStay"));
}

const NO_SEAT = { side: null, groupNo: null, seatNo: null };

/**
 * Team vs team with fixed pairs: put a player in a seat, or open it up.
 *
 * Picking somebody who hasn't signed up signs them up. Picking somebody who has a
 * seat already swaps the two. Once there are games, they follow the seats: what
 * is still to be played is played by whoever is in the pair now, and what has
 * been played stays with those who played it.
 *
 * `was` is who the organizer saw in the seat, so that two organizers can't undo
 * each other's picks without noticing.
 */
export async function setSeatAction(
  sessionId: string,
  seat: Seat,
  playerId: string | null,
  was: string | null,
): Promise<void> {
  await requireOrganizer(sessionId);
  const t = await getT();
  await inTransaction(async (db) => {
    await lockSession(db, sessionId);
    const session = await requireMutableRoster(db, sessionId);
    const groupPairs = session.groupPairs ?? [];
    if (session.format !== "versus_pairs" || !isSeat(groupPairs, seat)) {
      throw new Refusal(t("err.actionFailed"));
    }

    const seated = (
      await db
        .select({ playerId: signups.playerId, side: signups.side, group: signups.groupNo, seat: signups.seatNo })
        .from(signups)
        .where(and(eq(signups.sessionId, sessionId), isNotNull(signups.seatNo)))
    ) as Array<Seat & { playerId: string }>;
    const now = seated.find((s) => s.side === seat.side && s.group === seat.group && s.seat === seat.seat);
    if ((now?.playerId ?? null) !== was) throw new Refusal(t("pairs.changed"));
    if (playerId === was) return;

    // The seat the player is leaving goes to whoever makes room for them.
    const left = seated.find((s) => s.playerId === playerId && isSeat(groupPairs, s));
    const moves: Array<{ playerId: string; to: Seat }> = [
      ...(playerId ? [{ playerId, to: seat }] : []),
      ...(was && left ? [{ playerId: was, to: left }] : []),
    ];

    const games = await db.select().from(matches).where(eq(matches.sessionId, sessionId));
    for (const move of moves) {
      const [player] = await db
        .select({ username: players.username, active: players.active })
        .from(players)
        .where(eq(players.id, move.playerId));
      if (!player?.active) throw new Refusal(t("err.inviteUnknown"));
      // A result for one team can't become one against it, nor can a voided one that may come back.
      const other = (m: (typeof games)[number]) => (move.to.side === 1 ? [m.b1, m.b2] : [m.a1, m.a2]);
      if (games.some((m) => m.status !== "scheduled" && other(m).includes(move.playerId))) {
        throw new Refusal(t("pairs.otherTeam", { name: player.username }));
      }
    }

    // Out before in: a seat holds one player.
    await db
      .update(signups)
      .set(NO_SEAT)
      .where(
        and(
          eq(signups.sessionId, sessionId),
          inArray(signups.playerId, [playerId, was].filter((id) => id !== null)),
        ),
      );
    for (const { playerId: id, to } of moves) {
      const place = { side: to.side, groupNo: to.group, seatNo: to.seat };
      await db
        .insert(signups)
        .values({ sessionId, playerId: id, state: "in", addedByOrganizer: true, ...place })
        .onConflictDoUpdate({
          target: [signups.sessionId, signups.playerId],
          set: { state: "in", waitlistPos: null, attended: true, ...place },
        });
    }

    await db.execute(sql`update ${sessions} set max_players=greatest(max_players,${occupiedPlaces(sessionId)}) where id=${sessionId}::uuid`);
    await resequence(db, sessionId);
    if (games.length > 0) await syncPairGames(db, sessionId);
  });
  refreshRoster(sessionId);
}
