"use server";

import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { canOrganizeSession } from "@/lib/auth/policy";
import { requireOrganizer } from "@/lib/sessions/guards";
import { inTransaction, lockSession, type Transaction } from "@/lib/db/transaction";
import { auditLog, matches, mlpTeams, mlpTies, players, ratingEvents, rounds, sessions, signups } from "@/lib/db/schema";
import { getT } from "@/lib/i18n/server";
import { Refusal } from "@/lib/refusal";
import { hasExplicitOpeningPairs, lineups, members, outcome, roundRobinReady, semiResults, standings, validMlpConfig, validateTeams, type Encounter, type Stage, type Team } from "./rules";
import { roundRobinSchedule, twoCourtSchedule, type PlannedEncounter } from "./schedule";

function refresh(id: string) {
  revalidatePath(`/s/${id}`); revalidatePath(`/s/${id}/play`);
}

async function organize<T>(id: string, work: (db: Transaction, context: { actorId: string; teamCount: number; courtCount: number; randomMixed: boolean }) => Promise<T>, live: boolean | null = true) {
  const { me } = await requireOrganizer(id);
  const t = await getT();
  return inTransaction(async db => {
    await lockSession(db, id);
    const [session] = await db.select().from(sessions).where(eq(sessions.id,id));
    if (!session || !canOrganizeSession(me,session)) throw new Refusal(t("err.notOrganizer"));
    if (session.format !== "mlp" || !validMlpConfig(session.courtCount,session.maxPlayers)) {
      throw new Refusal(t("mlp.error.setup"));
    }
    if (live !== null && (live ? session.status !== "live" : !["open","live"].includes(session.status))) {
      throw new Refusal(t("err.startFirst"));
    }
    return work(db,{actorId:me.id,teamCount:session.maxPlayers/4,courtCount:session.courtCount,randomMixed:!!session.mlpRandomMixed});
  });
}

export async function saveMlpTeamsAction(sessionId: string, input: unknown, randomMixed = false): Promise<void> {
  const t = await getT();
  if(typeof randomMixed!=="boolean") throw new Refusal(t("mlp.error.mixedMode"));
  await organize(sessionId, async (db,{teamCount,actorId,randomMixed:before}) => {
    const existing = await db.select({id:rounds.id}).from(rounds).where(eq(rounds.sessionId,sessionId)).limit(1);
    if (existing.length) throw new Refusal(t("mlp.error.teamsLocked"));
    const roster = await db.select({id:players.id}).from(signups)
      .innerJoin(players,eq(players.id,signups.playerId))
      .where(and(eq(signups.sessionId,sessionId),eq(signups.state,"in"),eq(signups.attended,true)));
    if (!validateTeams(input,new Set(roster.map(p=>p.id)),teamCount)) {
      throw new Refusal(t("mlp.error.teams"));
    }
    await db.update(sessions).set({mlpRandomMixed:randomMixed}).where(eq(sessions.id,sessionId));
    if(before!==randomMixed) await db.insert(auditLog).values({actorId,action:"mlp.set_mixed_opponents",targetType:"session",targetId:sessionId,
      detail:JSON.stringify({before,after:randomMixed})});
    await db.delete(mlpTeams).where(eq(mlpTeams.sessionId,sessionId));
    await db.insert(mlpTeams).values(input.map((team,i)=>({
      sessionId,slot:i+1,name:team.name.trim(),m1:team.m1,m2:team.m2,w1:team.w1,w2:team.w2,
      women1:team.women1,women2:team.women2,men1:team.men1,men2:team.men2,
    })));
  },false);
  refresh(sessionId);
}

/** One-time correction of an entirely unplayed legacy draw. Preserve its
 * roster, mixed pairs, opponents, rounds, courts, timestamps and session state.
 * The session lock also serializes score entry against this correction. */
export async function correctMlpOpeningPairsAction(sessionId: string, input: unknown): Promise<void> {
  const t=await getT();
  await organize(sessionId,async (db,{actorId,teamCount})=>{
    const teams=await db.select().from(mlpTeams).where(eq(mlpTeams.sessionId,sessionId)).orderBy(asc(mlpTeams.slot));
    const gs=await db.select().from(matches).where(eq(matches.sessionId,sessionId));
    const ties=await db.select().from(mlpTies).where(eq(mlpTies.sessionId,sessionId));
    const events=gs.length ? await db.select({id:ratingEvents.id}).from(ratingEvents)
      .where(inArray(ratingEvents.matchId,gs.map(g=>g.id))).limit(1) : [];
    if(teams.some(hasExplicitOpeningPairs) || !gs.length || events.length ||
      gs.some(g=>g.status!=="scheduled" || g.scoreA!==null || g.scoreB!==null || g.enteredBy!==null || g.editedAt!==null) ||
      ties.some(tie=>tie.stage!=="robin" || tie.tiebreakWinner!==null || tie.decisionNote)) throw new Refusal(t("mlp.error.correction"));
    if(!validateTeams(input,new Set(teams.flatMap(members)),teamCount) ||
      input.some((team,i)=>(["name","m1","m2","w1","w2"] as const).some(key=>team[key]!==teams[i]?.[key]))) {
      throw new Refusal(t("mlp.error.correction"));
    }
    const updated=teams.map((team,i)=>({...team,women1:input[i].women1!,women2:input[i].women2!,men1:input[i].men1!,men2:input[i].men2!}));
    const byId=new Map(updated.map(team=>[team.id,team]));
    if(ties.length!==teamCount*(teamCount-1)/2 || gs.length!==ties.length*4) throw new Refusal(t("mlp.error.correction"));
    for(const tie of ties) {
      const a=byId.get(tie.teamAId),b=byId.get(tie.teamBId);
      if(!a || !b) throw new Refusal(t("mlp.error.correction"));
      for(const g of lineups(a,b,tie.mixedCrossed)) {
        const found=gs.filter(m=>m.mlpTieId===tie.id&&m.mlpGame===g.kind);
        if(found.length!==1) throw new Refusal(t("mlp.error.correction"));
        // Mixed lineups must already match; this action cannot change them.
        if(g.kind.startsWith("mixed")) {
          if([found[0].a1,found[0].a2,found[0].b1,found[0].b2].some((p,i)=>p!==g.players[i])) throw new Refusal(t("mlp.error.correction"));
        } else {
          await db.update(matches).set({a1:g.players[0],a2:g.players[1],b1:g.players[2],b2:g.players[3]})
            .where(eq(matches.id,found[0].id));
        }
      }
    }
    for(const team of updated) await db.update(mlpTeams).set({women1:team.women1,women2:team.women2,men1:team.men1,men2:team.men2})
      .where(eq(mlpTeams.id,team.id));
    await db.insert(auditLog).values({actorId,action:"mlp.correct_opening_pairs",targetType:"session",targetId:sessionId,
      detail:JSON.stringify({before:teams,after:updated})});
  },null);
  refresh(sessionId);
}

async function readEncounters(db: Transaction, sessionId: string): Promise<Encounter[]> {
  const ties = await db.select().from(mlpTies).where(eq(mlpTies.sessionId,sessionId)).orderBy(asc(mlpTies.index));
  const gs = await db.select().from(matches).where(eq(matches.sessionId,sessionId));
  return ties.map(t=>({...t,games:gs.filter(g=>g.mlpTieId===t.id).map(g=>({
    kind:g.mlpGame,scoreA:g.scoreA,scoreB:g.scoreB,status:g.status,
  }))}));
}

async function appendSchedule(db: Transaction, sessionId: string, teams: Team[],
  plan: PlannedEncounter[], stage: Stage, randomMixed = false) {
  const [lastRound] = await db.select({n:sql<number>`coalesce(max(${rounds.index}),0)::int`})
    .from(rounds).where(eq(rounds.sessionId,sessionId));
  const [lastTie] = await db.select({n:sql<number>`coalesce(max(${mlpTies.index}),0)::int`,
    block:sql<number>`coalesce(max(${mlpTies.block}),0)::int`})
    .from(mlpTies).where(eq(mlpTies.sessionId,sessionId));
  let nextTie = lastTie.n;
  const baseTime = Date.now();
  const waveCount = 1 + Math.max(...plan.flatMap(tie=>tie.games.map(g=>g.wave)));
  const waveRows = await db.insert(rounds).values(Array.from({length:waveCount},(_,w)=>({
    sessionId,index:lastRound.n+w+1,state:"active" as const,stage,
  }))).returning();
  waveRows.sort((a,b)=>a.index-b.index);
  for (const planned of plan) {
    const a=teams[planned.teams[0]], b=teams[planned.teams[1]];
    // One coin flip selects a complete bijection of fixed pairs. Reusing it for
    // both mixed games prevents duplicate opponents and double-booked players.
    const mixedCrossed=randomMixed && Math.random()<0.5;
    const [tie] = await db.insert(mlpTies).values({sessionId,stage,index:++nextTie,
      block:lastTie.block+planned.block,teamAId:a.id,teamBId:b.id,mixedCrossed}).returning();
    const chosen=lineups(a,b,mixedCrossed);
    await db.insert(matches).values(planned.games.map(({kind,wave,court})=>{
      const g=chosen.find(g=>g.kind===kind)!;
      return {
        sessionId,roundId:waveRows[wave].id,courtNo:court,
        a1:g.players[0],a2:g.players[1],b1:g.players[2],b2:g.players[3],
        mlpTieId:tie.id,mlpGame:g.kind,status:"scheduled" as const,
        // Sequential waves must replay in the same order even when one
        // transaction creates them all (Postgres now() would be identical).
        playedAt:new Date(baseTime+wave),
      };
    }));
  }
}

export async function createMlpScheduleAction(sessionId: string): Promise<void> {
  const t = await getT();
  await organize(sessionId,async (db,{teamCount,courtCount,randomMixed})=>{
    const existing = await db.select({id:rounds.id}).from(rounds).where(eq(rounds.sessionId,sessionId)).limit(1);
    if (existing.length) throw new Refusal(t("mlp.error.teamsLocked"));
    const teams=await db.select().from(mlpTeams).where(eq(mlpTeams.sessionId,sessionId)).orderBy(asc(mlpTeams.slot));
    const roster=await db.select({id:players.id}).from(signups)
      .innerJoin(players,eq(players.id,signups.playerId)).where(and(eq(signups.sessionId,sessionId),
        eq(signups.state,"in"),eq(signups.attended,true)));
    if (!validateTeams(teams,new Set(roster.map(p=>p.id)),teamCount)) {
      throw new Refusal(t("mlp.error.teams"));
    }
    await appendSchedule(db,sessionId,teams,roundRobinSchedule(teamCount,courtCount),"robin",randomMixed);
  });
  refresh(sessionId);
}

/** Remove only unplayed dependent stages to permit an upstream correction. */
export async function removeMlpPlayoffsAction(sessionId:string):Promise<void> {
  const t=await getT();
  await organize(sessionId,async db=>{
    const ties=await readEncounters(db,sessionId);
    const stage=ties.some(t=>t.stage==="final") ? "final" : "semifinal";
    const doomed=ties.filter(t=>t.stage===stage);
    if(!doomed.length || doomed.some(t=>t.games.some(g=>g.status!=="scheduled"))) {
      throw new Refusal(t("err.roundScored"));
    }
    await db.delete(mlpTies).where(inArray(mlpTies.id,doomed.map(t=>t.id)));
    await db.delete(rounds).where(and(eq(rounds.sessionId,sessionId),eq(rounds.stage,stage)));
  },null);
  refresh(sessionId);
}
export async function addMlpPlayoffAction(sessionId: string): Promise<void> {
  const t = await getT();
  await organize(sessionId,async (db,{randomMixed})=>{
    const teams=await db.select().from(mlpTeams).where(eq(mlpTeams.sessionId,sessionId)).orderBy(asc(mlpTeams.slot));
    const ties=await readEncounters(db,sessionId);
    if (ties.some(t=>t.stage==="final")) throw new Refusal(t("err.finalsExist"));
    const semis=ties.filter(t=>t.stage==="semifinal");
    if (semis.length) {
      const results=semiResults(ties);
      if (!results) throw new Refusal(t("mlp.error.playoffReady"));
      // Winners play for gold on courts 1–2 while the losers play for bronze on
      // 3–4 — the same waves, so the bronze match costs no extra time.
      const four=[...results.winners,...results.losers].map(id=>teams.find(t=>t.id===id)!);
      await appendSchedule(db,sessionId,four,twoCourtSchedule([[[0,1],[2,3]]]),"final",randomMixed);
    } else {
      const robin=ties.filter(t=>t.stage==="robin");
      if (!roundRobinReady(teams,robin)) {
        throw new Refusal(t("mlp.error.playoffReady"));
      }
      const seeds=standings(teams,robin).map(r=>r.team);
      await appendSchedule(db,sessionId,seeds,twoCourtSchedule([[[0,3],[1,2]]]),"semifinal",randomMixed);
    }
  });
  refresh(sessionId);
}

export async function setMlpTiebreakAction(sessionId: string, tieId: string, decision: string, note: string = ""): Promise<void> {
  const t=await getT();
  if(typeof note!=="string" || note.trim().length>500) throw new Refusal(t("mlp.error.note"));
  const decisionNote=note.trim() || null;
  await organize(sessionId,async (db,{actorId})=>{
    const ties=await readEncounters(db,sessionId);
    const tie=ties.find(t=>t.id===tieId);
    if (!tie || ![tie.teamAId,tie.teamBId,"draw"].includes(decision)) throw new Refusal(t("mlp.error.tie"));
    const draw=decision==="draw";
    if(draw && tie.stage!=="robin") throw new Refusal(t("mlp.error.playoffDraw"));
    const winner=draw?null:decision;
    const result=outcome({...tie,tiebreakWinner:null});
    if (result.reason!=="tied" && result.reason!=="draw") throw new Refusal(t("mlp.error.tie"));
    const changed=tie.tiebreakWinner!==winner;
    if (changed && ties.some(other=>tie.stage==="robin" ? other.stage!=="robin" : tie.stage==="semifinal" && other.stage==="final")) {
      throw new Refusal(t("mlp.error.downstream"));
    }
    await db.update(mlpTies).set({tiebreakWinner:winner,decisionNote}).where(eq(mlpTies.id,tieId));
    await db.insert(auditLog).values({actorId,action:"mlp.tiebreak",targetType:"mlp_tie",targetId:tieId,
      detail:JSON.stringify({before:{winner:tie.tiebreakWinner,draw:outcome(tie).draw,note:tie.decisionNote??null},after:{winner,draw,note:decisionNote}})});
  },null);
  refresh(sessionId);
}
