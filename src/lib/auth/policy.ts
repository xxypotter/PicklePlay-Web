/**
 * The permission policy — who may do what.
 *
 * Deliberately free of imports beyond types and Refusal (which has none of its
 * own): this module has to be safe for
 * client components, server components, and plain unit tests alike. The
 * enforcement helpers that read the current session live in permissions.ts,
 * which cannot be imported from a client bundle.
 */
import { Refusal } from "@/lib/refusal";
import type { Role } from "./types";

/** Higher rank implies every permission of the ranks below it. */
const RANK: Record<Role, number> = { player: 0, admin: 1, superadmin: 2 };

export const isAtLeast = (role: Role, minimum: Role) => RANK[role] >= RANK[minimum];

/** May create sessions at all. Says nothing about *whose* sessions. */
export const canManageSessions = (role: Role) => isAtLeast(role, "admin");
/** Deliberately superadmin-only: group owners decide who can administer. */
export const canManageRoles = (role: Role) => isAtLeast(role, "superadmin");

/*
 * Controls that act on the whole group at once rather than on one session or
 * one player, so they sit with the owner rather than with everyone holding an
 * admin badge.
 */

/** A rebuild moves every rating in the group in one press. */
export const canRecomputeRatings = (role: Role) => isAtLeast(role, "superadmin");
/** These controls also reveal whether the deploy is holding credentials. */
export const canRunBackup = (role: Role) => isAtLeast(role, "superadmin");
/** Closing sign-ups turns away everyone who has the link. */
export const canManageSignups = (role: Role) => isAtLeast(role, "superadmin");

/**
 * Whose PIN may be reset.
 *
 * A reset is as good as taking the account over, so it follows the hierarchy
 * strictly: an admin may reset a player, only a super admin another admin, and
 * nobody a super admin from inside the app.
 */
export const canResetPin = (actor: Role, target: Role): boolean =>
  target !== "superadmin" && isAtLeast(actor, target === "admin" ? "superadmin" : "admin");

// ---------------------------------------------------------------------------
// Session-scoped permissions
// ---------------------------------------------------------------------------

/** Just enough of a session to decide who may act on it. */
export interface SessionScope {
  createdBy: string | null;
  status: "draft" | "open" | "live" | "closed";
}

export interface Actor {
  id: string;
  role: Role;
}

/**
 * Who may run a session: its details, its roster, its rounds, ending it,
 * deleting it.
 *
 * Organizing a session — not holding the admin role — is what grants control
 * over it. With two admins a blanket "admins manage sessions" rule is merely
 * untidy; with ten it means anyone can restart someone else's night, rebuild
 * their schedule, or delete it out from under them. Ownership scopes that back
 * to the person actually running the game.
 *
 * The superadmin is the deliberate exception, so somebody can always step in
 * when an organizer is unreachable. A session whose creator has been deleted
 * (createdBy goes null) likewise falls to the superadmin rather than to
 * everyone.
 */
export const canOrganizeSession = (actor: Actor, session: SessionScope): boolean =>
  isAtLeast(actor.role, "superadmin") ||
  (isAtLeast(actor.role, "admin") &&
    session.createdBy !== null &&
    session.createdBy === actor.id);

/**
 * Who may record or change a score.
 *
 * While a night is running, whoever is on court needs to enter the number, and
 * any admin present should be able to help — waiting for the organizer to walk
 * over is how scores get lost. Once the session is closed the result stops
 * being a live scoreboard and becomes a record, so amending it narrows to the
 * organizer.
 */
/**
 * Who may even know a session exists.
 *
 * Private sessions are the super admin's to run: they appear in the listings
 * only for them and for the people actually playing. Everyone else gets the
 * same answer as for a session that was never created.
 *
 * Deliberately narrow. It hides the *event*, not its consequences — the matches
 * still rate, the players still see them in their own record, and the rankings
 * still move. Anything wider would be a way to play unrated games that quietly
 * counted, which is the one thing a rating system must not allow.
 */
export const canSeeSession = (
  actor: Actor | null,
  session: { isPrivate: boolean; createdBy: string | null },
  playing: boolean,
): boolean => {
  if (!session.isPrivate) return true;
  if (!actor) return false;
  return (
    playing ||
    isAtLeast(actor.role, "superadmin") ||
    (session.createdBy !== null && session.createdBy === actor.id)
  );
};

/** Only the super admin may create a session nobody else can see. */
export const canCreatePrivateSession = (actor: Actor): boolean =>
  isAtLeast(actor.role, "superadmin");

/** A team event is a special occasion that takes its own setting up, so not every admin's to run. */
export const canOrganizeTeamEvents = (actor: Actor): boolean =>
  isAtLeast(actor.role, "superadmin");

export const canScoreMatch = (
  actor: Actor,
  session: SessionScope,
  playedInIt: boolean,
): boolean =>
  session.status === "closed"
    ? canOrganizeSession(actor, session)
    : playedInIt || isAtLeast(actor.role, "admin");

/**
 * Who may void a match, and who may put it back.
 *
 * Narrower than scoring, and deliberately narrower than organizing. A wrong
 * score is a correction anybody on court can make; voiding says the game did
 * not happen, which removes it from four people's records and moves everyone's
 * rating. That is not a courtside decision, and it should not be one an
 * organizer can take about their own night without a second pair of eyes.
 *
 * Nothing is destroyed either way — a voided match keeps its score and can be
 * restored — so the cost of asking the owner is a message, not lost data.
 */
export const canVoidMatch = (actor: Actor): boolean =>
  isAtLeast(actor.role, "superadmin");

/**
 * Who may overwrite someone's rating.
 *
 * An admin may correct a player's number, and their own. They may not touch a
 * peer's, and certainly not the superadmin's. The rating is the thing this app
 * exists to keep honest; admins able to rewrite each other's turns every
 * disagreement into an edit war with no referee, and an admin able to rewrite
 * the superadmin's has quietly outranked them.
 *
 * Same shape as resetPinAction's rule, for the same reason — both are ways to
 * reach past your own level.
 */
export const canAdjustRating = (
  actor: Actor,
  target: { id: string; role: Role },
): boolean => {
  if (isAtLeast(actor.role, "superadmin")) return true;
  if (!isAtLeast(actor.role, "admin")) return false;
  return target.id === actor.id || target.role === "player";
};

export class PermissionError extends Refusal {
  constructor(message = "Not authorized.") {
    super(message);
    this.name = "PermissionError";
  }
}
