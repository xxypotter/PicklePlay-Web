/**
 * The permission matrix, asserted directly.
 *
 * Hiding a button is not a permission check — server actions are public HTTP
 * endpoints. These tests pin the policy itself; each action additionally calls
 * requireRole() as its first statement so an unauthorized caller throws before
 * touching the database.
 */
import { describe, expect, it } from "vitest";
import {
  canAdjustRating,
  canManageRoles,
  canManageSessions,
  canManageSignups,
  canOrganizeSession,
  canOrganizeTeamEvents,
  canRecomputeRatings,
  canResetPin,
  canRunBackup,
  canScoreMatch,
  canVoidMatch,
  isAtLeast,
  type SessionScope,
} from "./policy";
import type { Role } from "./types";

const ROLES: Role[] = ["player", "admin", "superadmin"];

describe("role hierarchy", () => {
  it("is strictly ordered", () => {
    expect(isAtLeast("superadmin", "admin")).toBe(true);
    expect(isAtLeast("admin", "player")).toBe(true);
    expect(isAtLeast("admin", "superadmin")).toBe(false);
    expect(isAtLeast("player", "admin")).toBe(false);
  });

  it("makes every role satisfy itself", () => {
    for (const r of ROLES) expect(isAtLeast(r, r)).toBe(true);
  });
});

describe("what each role may do", () => {
  it("lets admins and above run the group", () => {
    for (const check of [canManageSessions]) {
      expect(check("player")).toBe(false);
      expect(check("admin")).toBe(true);
      expect(check("superadmin")).toBe(true);
    }
  });

  it("restricts granting and removing admin to the super admin alone", () => {
    expect(canManageRoles("player")).toBe(false);
    // The whole point: an admin cannot mint more admins, so "one person decides
    // who runs the group" stays true after the first promotion.
    expect(canManageRoles("admin")).toBe(false);
    expect(canManageRoles("superadmin")).toBe(true);
  });

  it("leaves opening and closing sign-ups to the super admin", () => {
    expect(ROLES.filter(canManageSignups)).toEqual(["superadmin"]);
  });

  it("resets a PIN only below your own level, and never a super admin's", () => {
    const may = (actor: Role) => ROLES.filter((target) => canResetPin(actor, target));
    expect(may("player")).toEqual([]);
    expect(may("admin")).toEqual(["player"]);
    expect(may("superadmin")).toEqual(["player", "admin"]);
  });

  it("gives a plain player no management rights at all", () => {
    const checks = [canManageSessions, canManageRoles];
    expect(checks.every((c) => c("player") === false)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Session-scoped permissions
// ---------------------------------------------------------------------------

const OWNER = { id: "owner", role: "admin" as Role };
const OTHER_ADMIN = { id: "other", role: "admin" as Role };
const SUPER = { id: "boss", role: "superadmin" as Role };
const PLAYER = { id: "pat", role: "player" as Role };

const session = (status: SessionScope["status"], createdBy: string | null = "owner") =>
  ({ createdBy, status }) as SessionScope;

describe("who may organize a session", () => {
  it("lets the admin who created it run it", () => {
    for (const s of ["open", "live", "closed"] as const) {
      expect(canOrganizeSession(OWNER, session(s))).toBe(true);
    }
  });

  it("keeps other admins out of someone else's session", () => {
    // The point of the whole change: with many admins, a blanket admin check
    // means anyone can restart or delete a night they have nothing to do with.
    for (const s of ["open", "live", "closed"] as const) {
      expect(canOrganizeSession(OTHER_ADMIN, session(s))).toBe(false);
    }
  });

  it("lets the superadmin run anyone's session", () => {
    for (const s of ["open", "live", "closed"] as const) {
      expect(canOrganizeSession(SUPER, session(s))).toBe(true);
    }
  });

  it("never lets a plain player organize, even their own", () => {
    expect(canOrganizeSession(PLAYER, session("open", "pat"))).toBe(false);
  });

  it("falls back to the superadmin when the creator is gone", () => {
    // createdBy goes null if the account is deleted; that must not open the
    // session up to every admin.
    expect(canOrganizeSession(OTHER_ADMIN, session("open", null))).toBe(false);
    expect(canOrganizeSession(OWNER, session("open", null))).toBe(false);
    expect(canOrganizeSession(SUPER, session("open", null))).toBe(true);
  });

  it("leaves team events to the super admin", () => {
    expect([SUPER, OWNER, OTHER_ADMIN, PLAYER].map(canOrganizeTeamEvents)).toEqual([true, false, false, false]);
  });
});

describe("who may score a match", () => {
  it("lets a participant score while the session is live", () => {
    expect(canScoreMatch(PLAYER, session("live"), true)).toBe(true);
  });

  it("refuses a player who wasn't in the match", () => {
    expect(canScoreMatch(PLAYER, session("live"), false)).toBe(false);
  });

  it("lets any admin help out while the session is live", () => {
    expect(canScoreMatch(OTHER_ADMIN, session("live"), false)).toBe(true);
    expect(canScoreMatch(OWNER, session("live"), false)).toBe(true);
  });

  it("narrows to the organizer once the session is closed", () => {
    // A finished night is a record, not a scoreboard.
    expect(canScoreMatch(PLAYER, session("closed"), true)).toBe(false);
    expect(canScoreMatch(OTHER_ADMIN, session("closed"), false)).toBe(false);
    expect(canScoreMatch(OWNER, session("closed"), false)).toBe(true);
    expect(canScoreMatch(SUPER, session("closed"), false)).toBe(true);
  });

  it("still lets participants score a session that hasn't started", () => {
    expect(canScoreMatch(PLAYER, session("open"), true)).toBe(true);
  });
});

describe("owner-level controls", () => {
  it("keeps recomputing and backups with the super admin", () => {
    // Each acts on the whole group at once, so an admin badge isn't enough.
    for (const check of [canRecomputeRatings, canRunBackup]) {
      expect(check("player")).toBe(false);
      expect(check("admin")).toBe(false);
      expect(check("superadmin")).toBe(true);
    }
  });
});

describe("who may overwrite a rating", () => {
  const player = { id: "pat", role: "player" as Role };
  const otherAdmin = { id: "other", role: "admin" as Role };
  const owner = { id: "owner", role: "admin" as Role };
  const boss = { id: "boss", role: "superadmin" as Role };

  it("lets an admin correct a player", () => {
    expect(canAdjustRating(OWNER, player)).toBe(true);
  });

  it("lets an admin correct their own", () => {
    expect(canAdjustRating(OWNER, owner)).toBe(true);
  });

  it("stops an admin reaching another admin", () => {
    // The reported bug: SummerX, an admin, could rewrite another admin's rating.
    expect(canAdjustRating(OWNER, otherAdmin)).toBe(false);
  });

  it("stops an admin reaching the super admin", () => {
    expect(canAdjustRating(OWNER, boss)).toBe(false);
  });

  it("lets the super admin correct anyone, including themselves", () => {
    for (const target of [player, otherAdmin, owner, boss]) {
      expect(canAdjustRating(SUPER, target)).toBe(true);
    }
  });

  it("gives a plain player no reach at all, not even their own", () => {
    // Players change their own rating through the re-seed flow, which has a
    // cooldown; this path deliberately isn't theirs.
    expect(canAdjustRating(PLAYER, player)).toBe(false);
  });
});

describe("who may void a match", () => {
  it("is the super admin and nobody else", () => {
    // Narrower than scoring, and narrower than organizing. Voiding says the
    // game did not happen: it leaves four people's records and moves everyone's
    // rating, which is not a call an organizer should make about their own
    // night unprompted.
    expect(canVoidMatch(SUPER)).toBe(true);
    expect(canVoidMatch(OWNER)).toBe(false);
    expect(canVoidMatch(OTHER_ADMIN)).toBe(false);
    expect(canVoidMatch(PLAYER)).toBe(false);
  });

  it("does not follow from being able to score the match", () => {
    // An admin on the night can enter any score, and still cannot void.
    const live = session("live");
    expect(canScoreMatch(OTHER_ADMIN, live, false)).toBe(true);
    expect(canVoidMatch(OTHER_ADMIN)).toBe(false);
  });
});

describe("who may change a score once the session has ended", () => {
  const closed = session("closed");

  it("lets the organizing admin correct their own night", () => {
    expect(canScoreMatch(OWNER, closed, false)).toBe(true);
    expect(canScoreMatch(OWNER, closed, true)).toBe(true);
  });

  it("lets the super admin correct anyone's", () => {
    expect(canScoreMatch(SUPER, closed, false)).toBe(true);
  });

  it("shuts out everyone else, including people who played in it", () => {
    // Playing in a match is enough while the night is live and stops being
    // enough the moment it closes — a finished session is a record.
    expect(canScoreMatch(PLAYER, closed, true)).toBe(false);
    expect(canScoreMatch(OTHER_ADMIN, closed, true)).toBe(false);
    expect(canScoreMatch(OTHER_ADMIN, closed, false)).toBe(false);
  });

  it("still lets a player score their own match while it is live", () => {
    expect(canScoreMatch(PLAYER, session("live"), true)).toBe(true);
    expect(canScoreMatch(PLAYER, session("live"), false)).toBe(false);
  });
});
