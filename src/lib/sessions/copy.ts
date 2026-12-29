/**
 * What "copy this session" carries over.
 *
 * Two ways to copy. **Copy to a new session** takes the setup only: title,
 * place, courts, capacity, format, notes, whether it rates — a new night is a
 * new sign-up. **Copy with players** (v1.7) is for a standing group that plays
 * as it did last week: everyone signed up comes too, in the same order, plus
 * the Mini MLP teams and lineups, the fixed pairs, or who was on which side in
 * team vs team. Never the date: the source
 * is in the past, so the form moves it to the coming occurrence of the same
 * weekday and time, in the browser (see `nextWeekly`).
 *
 * Pure, so the awkward cases below are tested rather than remembered.
 */
import { type Actor, canOrganizeTeamEvents } from "@/lib/auth/policy";
import type { Side } from "@/lib/matchmaking/generator";
import { validateTeams } from "@/lib/mlp/rules";

/** Every format there is to pick, in the order the forms show them. Anything else is an old enum value. */
export const OFFERED_FORMATS = ["regular", "opponent", "balanced", "gender", "fixed", "versus", "versus_pairs", "swiss", "mlp", "custom"] as const;
export type OfferedFormat = (typeof OFFERED_FORMATS)[number];

import { maxCourtsFor, PLAYERS_PER_COURT } from "./limits";
import { isSeat, playersIn, type Seat } from "./lineup";
import { isTeamEvent } from "./versus";
export { MAX_COURTS, PLAYERS_PER_COURT } from "./limits";
const MIN_PLAYERS = 4;

/**
 * The formats this person may pick: what the forms offer them, and all the server
 * accepts from them. Team events are a super admin's to organize. A session being
 * edited may keep the format it has, whoever edits it.
 */
export const formatsFor = (me: Actor, current?: string): OfferedFormat[] =>
  OFFERED_FORMATS.filter((f) => !isTeamEvent(f) || f === current || canOrganizeTeamEvents(me));

export interface CopyableSession {
  mlpRandomMixed?: boolean;
  teamNames?: string[] | null;
  groupPairs?: number[] | null;
  title: string;
  location: string | null;
  startsAt: Date;
  courtNames: string[];
  maxPlayers: number;
  format: string;
  notes: string | null;
  rated: boolean;
  isPrivate: boolean;
}

/** Plain values, safe to hand from the server page to the client form. */
export interface CopySource {
  mlpRandomMixed?: boolean;
  /** Team vs team source: what its two teams were called. */
  teamNames?: string[];
  /** Team vs team with fixed pairs: how many pairs each team had per group. */
  groupPairs?: number[];
  title: string;
  location: string;
  /**
   * The source hasn't ended, so this is a copy to try things out on: it says so in
   * its title, and starts out not rated and, where that can be chosen, private.
   */
  testCopy?: boolean;
  /** The source still lies ahead, so a copy to test with keeps its date. */
  keepDate?: boolean;
  /** The source's start, as ISO. The form works out the new date from it. */
  startsAt: string;
  courts: string[];
  maxPlayers: number;
  format: OfferedFormat;
  notes: string;
  rated: boolean;
  isPrivate: boolean;
  /** Copy with players only. The source id, so Create can re-read its teams. */
  copyFrom?: string;
  /** Copy with players only: player ids, confirmed first, then the waitlist. */
  players?: string[];
  /** Mini MLP source: its teams, with every lineup spelled out. */
  teams?: CopiedTeam[];
  /** Fixed-partner source: its pairs. */
  pairs?: Array<[string, string]>;
  /** Team vs team source, copied with players: who was on which team. */
  sides?: Record<string, Side>;
  /** The same with fixed pairs: who sat where. */
  seats?: Record<string, Seat>;
}

export interface CopiedTeam {
  name: string;
  m1: string; m2: string; w1: string; w2: string;
  women1: string; women2: string; men1: string; men2: string;
}

export interface CopyableSignup {
  playerId: string;
  state: "in" | "waitlist" | "out";
  waitlistPos: number | null;
  createdAt: Date;
}

/**
 * Everyone signed up last time, in the order they would be seated: confirmed
 * players by when they joined, then the waitlist in queue order. Players marked
 * absent on the night are still signed up, so they come too — the organizer
 * can untick them. Anyone who opted out said they weren't coming, and doesn't.
 */
export function copyRoster(rows: readonly CopyableSignup[]): string[] {
  const confirmed = rows
    .filter((r) => r.state === "in")
    .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  const waiting = rows
    .filter((r) => r.state === "waitlist")
    .sort((a, b) => (a.waitlistPos ?? Infinity) - (b.waitlistPos ?? Infinity));
  return [...confirmed, ...waiting].map((r) => r.playerId);
}

/**
 * The players Create will mark in: the first `maxPlayers` picked. The rest
 * queue, so they can't be in a team or a pair yet.
 */
const confirmedOf = (invited: readonly string[], maxPlayers: number) =>
  new Set(invited.slice(0, maxPlayers));

/**
 * Whether copied Mini MLP teams can be kept. All or nothing: a draw needs every
 * team whole, so one missing player means setting the teams up again. The same
 * validation a saved setup gets, against the players the new session confirms.
 */
export function teamsCarryOver(
  teams: readonly CopiedTeam[] | undefined,
  format: string,
  maxPlayers: number,
  invited: readonly string[],
): boolean {
  if (!teams?.length || format !== "mlp" || maxPlayers !== teams.length * 4) return false;
  return validateTeams([...teams], confirmedOf(invited, maxPlayers), teams.length);
}

/** Copied fixed pairs whose two players are both confirmed; the rest are dropped. */
export function pairsCarryOver(
  pairs: ReadonlyArray<readonly [string, string]> | undefined,
  format: string,
  maxPlayers: number,
  invited: readonly string[],
): Array<[string, string]> {
  if ((format !== "fixed" && format !== "swiss") || !pairs) return [];
  const confirmed = confirmedOf(invited, maxPlayers);
  const used = new Set<string>();
  const kept: Array<[string, string]> = [];
  for (const [a, b] of pairs) {
    if (a === b || !confirmed.has(a) || !confirmed.has(b) || used.has(a) || used.has(b)) continue;
    used.add(a); used.add(b);
    kept.push([a, b]);
  }
  return kept;
}

/** Copied seats of confirmed players, as far as the new event still has them. */
export function seatsCarryOver(
  seats: Readonly<Record<string, Seat>> | undefined,
  groupPairs: readonly number[] | null,
  maxPlayers: number,
  invited: readonly string[],
): Record<string, Seat> {
  if (!seats || !groupPairs) return {};
  const confirmed = confirmedOf(invited, maxPlayers);
  return Object.fromEntries(
    Object.entries(seats).filter(([id, seat]) => confirmed.has(id) && isSeat(groupPairs, seat)),
  );
}

export function copySourceFrom(
  session: CopyableSession,
  /** May this user create a private session? Only then does "private" carry over. */
  canMakePrivate: boolean,
): CopySource {
  const courtNames = session.courtNames.slice(0, maxCourtsFor(session.format));
  const seatCap = Math.max(1, courtNames.length) * PLAYERS_PER_COURT;

  return {
    title: session.title,
    location: session.location ?? "",
    startsAt: session.startsAt.toISOString(),
    courts: courtNames,
    /*
     * Clamped to what the form will accept. The cap can legitimately end a
     * night higher than the courts allow — an organizer adding a latecomer
     * raises it to fit — and copying that as-is would open the form already
     * showing an error the organizer did not make.
     */
    maxPlayers: session.groupPairs
      ? playersIn(session.groupPairs)
      : Math.min(Math.max(session.maxPlayers, MIN_PLAYERS), seatCap),
    // An old session may carry a format the form no longer offers.
    format: (OFFERED_FORMATS as readonly string[]).includes(session.format)
      ? (session.format as CopySource["format"])
      : "regular",
    notes: session.notes ?? "",
    ...(session.format==="mlp"?{mlpRandomMixed:session.mlpRandomMixed??false}:{}),
    ...(isTeamEvent(session.format) ? { teamNames: session.teamNames ?? [] } : {}),
    ...(session.groupPairs ? { groupPairs: session.groupPairs } : {}),
    rated: session.rated,
    // Private is the super admin's alone; anyone else's copy is simply public.
    isPrivate: canMakePrivate && session.isPrivate,
  };
}
