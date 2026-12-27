/** Explicit opt-in (RUN_DEV_INTEGRATION=1). Never runs against production. Real DB, mocked request identity and cookies. */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { config } from "dotenv";
import { and, eq, gte, inArray, like, sql } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { auditLog, authTokens, loginAttempts, players, ratingSeeds, settings } from "@/lib/db/schema";
import { makeT } from "@/lib/i18n/translate";

const jar = new Map<string, { value: string; expires?: Date }>();
let me: { id: string; username: string; displayName: null; role: "player"; locale: null; renewDue: boolean };

vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (jar.has(name) ? { name, value: jar.get(name)!.value } : undefined),
    set: (name: string, value: string, opts?: { expires?: Date }) => void jar.set(name, { value, expires: opts?.expires }),
    delete: (name: string) => void jar.delete(name),
  }),
  headers: async () => new Headers(),
}));
vi.mock("next/navigation", () => ({ redirect: (url: string) => { throw new Error(`redirect:${url}`); } }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/auth/permissions", () => ({ requireLogin: async () => me, requireAdmin: async () => me, requireSuperAdmin: async () => me }));
vi.mock("@/lib/i18n/server", () => ({ getT: async () => makeT("en") }));

const t = makeT("en");
const db = () => getDb();

describe.skipIf(process.env.RUN_DEV_INTEGRATION !== "1")("v2.3 sign-in: change PIN, renewal, group-wide cap", () => {
  const id = randomUUID();
  const username = `v23auth_${id.slice(0, 8)}`;
  let verified = false;

  beforeAll(async () => {
    config({ path: ".env.local", quiet: true });
    if (new URL(process.env.DATABASE_URL!).pathname !== "/pickleplay_dev") throw new Error("Development DB required");
    const probe = await db().execute<{ name: string }>(sql`select current_database() as name`);
    if (probe.rows[0]?.name !== "pickleplay_dev") throw new Error("Development DB required");
    verified = true;
    const { hashPin } = await import("./pin");
    await db().insert(players).values({ id, username, usernameLower: username.toLowerCase(), pinHash: await hashPin("2468"), role: "player" });
    me = { id, username, displayName: null, role: "player", locale: null, renewDue: false };
  }, 30000);

  afterAll(async () => {
    if (!verified) return;
    await db().delete(loginAttempts).where(like(loginAttempts.usernameLower, "v23auth_%"));
    await db().delete(auditLog).where(inArray(auditLog.action, ["auth.busy"]));
    await db().delete(auditLog).where(eq(auditLog.actorId, id));
    await db().delete(players).where(like(players.usernameLower, "v23auth_%"));
  }, 30000);

  const form = (fields: Record<string, string>) => {
    const fd = new FormData();
    for (const [k, v] of Object.entries(fields)) fd.set(k, v);
    return fd;
  };

  it("refuses a wrong current PIN and counts it as a failed sign-in", async () => {
    const { changePinAction } = await import("./actions");
    const r = await changePinAction({}, form({ currentPin: "1111", newPin: "1234", newPinConfirm: "1234" }));
    expect(r).toEqual({ error: t("err.currentPinWrong"), field: "currentPin" });
    const rows = await db().select().from(loginAttempts).where(eq(loginAttempts.usernameLower, username.toLowerCase()));
    expect(rows.map((x) => x.succeeded)).toEqual([false]);
  }, 30000);

  it("changes the PIN, clears failures, keeps this phone signed in and signs out the others", async () => {
    const { changePinAction } = await import("./actions");
    const { createSession } = await import("./session");
    const { verifyPin } = await import("./pin");
    await createSession(id); // "another phone"
    const otherCookie = jar.get("pp_session")!.value;

    const r = await changePinAction({}, form({ currentPin: "2468", newPin: "1111", newPinConfirm: "1111" }));
    expect(r).toEqual({ ok: t("pin.changed") });

    const [row] = await db().select({ pinHash: players.pinHash }).from(players).where(eq(players.id, id));
    expect(await verifyPin("1111", row.pinHash)).toBe(true);
    expect(await verifyPin("2468", row.pinHash)).toBe(false);
    expect(await db().select().from(loginAttempts).where(eq(loginAttempts.usernameLower, username.toLowerCase()))).toHaveLength(0);
    // Exactly one live token, and it is the new cookie, not the other phone's.
    expect(await db().select().from(authTokens).where(eq(authTokens.playerId, id))).toHaveLength(1);
    expect(jar.get("pp_session")!.value).not.toBe(otherCookie);
    const audit = await db().select().from(auditLog).where(and(eq(auditLog.actorId, id), eq(auditLog.action, "player.change_pin")));
    expect(audit).toHaveLength(1);
  }, 30000);

  it("renews a valid sign-in for another 90 days, and never revives an expired one", async () => {
    const { renewSession, getCurrentPlayer } = await import("./session");
    // The current token (from the PIN change) is about to run out.
    await db().update(authTokens).set({ expiresAt: new Date(Date.now() + 10 * 86_400_000) }).where(eq(authTokens.playerId, id));
    const before = await getCurrentPlayer();
    expect(before?.renewDue).toBe(true);

    expect(await renewSession()).toBe(true);
    const [tok] = await db().select().from(authTokens).where(eq(authTokens.playerId, id));
    const days = (tok.expiresAt.getTime() - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(89.9);
    expect(jar.get("pp_session")!.expires!.getTime()).toBe(tok.expiresAt.getTime());

    // Expired: nothing to renew, and the row stays expired.
    await db().update(authTokens).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(authTokens.playerId, id));
    expect(await renewSession()).toBe(false);
    const [still] = await db().select().from(authTokens).where(eq(authTokens.playerId, id));
    expect(still.expiresAt.getTime()).toBeLessThan(Date.now());
  }, 30000);

  it("group budget: reserved before the PIN check, real names only, logged once, known phones exempt", async () => {
    const { reserveLoginAttempt } = await import("./rate-limit");
    const { hashPin } = await import("./pin");
    const { createSession } = await import("./session");
    const { loginAction } = await import("./actions");
    const extras = Array.from({ length: 6 }, (_, i) => ({ id: randomUUID(), username: `v23auth_x${i}_${id.slice(0, 6)}` }));
    const pinHash = await hashPin("1357");
    await db().insert(players).values(extras.map((x) => ({ id: x.id, username: x.username, usernameLower: x.username.toLowerCase(), pinHash, role: "player" as const })));
    try {
      const since = new Date(Date.now() - 15 * 60_000);
      const groupNow = async () => (await db().select({ n: sql<number>`count(*)::int` }).from(loginAttempts)
        .innerJoin(players, eq(players.usernameLower, loginAttempts.usernameLower))
        .where(and(eq(loginAttempts.succeeded, false), gte(loginAttempts.attemptedAt, since))))[0].n;

      // Typos and made-up names never count toward the group budget.
      await db().insert(loginAttempts).values(Array.from({ length: 40 }, (_, i) => ({ usernameLower: `v23auth_nobody${i}`, succeeded: false })));
      const base = await groupNow();
      expect(base).toBeLessThan(26);

      // Bring real-name failures to 26, then fire ten at once: exactly four may pass.
      await db().insert(loginAttempts).values(Array.from({ length: 26 - base }, () => ({ usernameLower: username.toLowerCase(), succeeded: false })));
      const burst = await Promise.all(Array.from({ length: 10 }, (_, i) =>
        reserveLoginAttempt(extras[i % 6].username.toLowerCase(), { groupCheck: true })));
      expect(burst.filter((r) => r.ok)).toHaveLength(4);
      expect(burst.filter((r) => !r.ok && r.reason === "busy")).toHaveLength(6);
      expect(await groupNow()).toBe(30);

      const logged = await db().select().from(auditLog).where(and(eq(auditLog.action, "auth.busy"), gte(auditLog.createdAt, since)));
      expect(logged).toHaveLength(1);

      // Signed-in actions skip the group budget; a new browser is paused.
      expect(await reserveLoginAttempt(extras[5].username.toLowerCase(), { groupCheck: false })).toEqual({ ok: true });
      jar.clear();
      const paused = await loginAction({}, form({ username: extras[4].username, pin: "1357" }));
      expect(paused).toEqual({ error: t("err.signInBusy"), field: "busy", typed: { username: extras[4].username } });

      // A phone that has signed in as that player before still gets in.
      await createSession(extras[4].id);
      jar.delete("pp_session");
      await expect(loginAction({}, form({ username: extras[4].username, pin: "1357" }))).rejects.toThrow("redirect:/");
    } finally {
      await db().delete(players).where(inArray(players.id, extras.map((x) => x.id)));
      await db().delete(loginAttempts).where(like(loginAttempts.usernameLower, "v23auth_%"));
    }
  }, 60000);

  it("lists real players who can't get in, and keeps their tries a month but unknown names a week", async () => {
    const { signInTrouble } = await import("./signin-trouble");
    const { pruneAuthTables } = await import("./housekeeping");
    const name = username.toLowerCase();
    const at = (days: number) => new Date(Date.now() - days * 86_400_000);
    await db().delete(authTokens).where(eq(authTokens.playerId, id));
    // Joined 40 days ago. The try before that was somebody without an account yet.
    await db().update(players).set({ createdAt: at(40) }).where(eq(players.id, id));
    await db().insert(loginAttempts).values([
      { usernameLower: name, succeeded: false, attemptedAt: at(41) },
      { usernameLower: name, succeeded: false, attemptedAt: at(0.5) },
      { usernameLower: name, succeeded: false, attemptedAt: at(8) },
      { usernameLower: name, succeeded: false, attemptedAt: at(31) },
      { usernameLower: "v23auth_nobody", succeeded: false, attemptedAt: at(0.5) },
      { usernameLower: "v23auth_nobody", succeeded: false, attemptedAt: at(8) },
    ]);

    const before = await signInTrouble();
    expect(before.some((x) => x.username.startsWith("v23auth_nobody"))).toBe(false);
    const mine = before.find((x) => x.id === id)!;
    expect(mine).toMatchObject({ username, role: "player", tries: 3, signedIn: false });
    expect(Math.abs(mine.lastAt.getTime() - at(0.5).getTime())).toBeLessThan(60_000);

    await pruneAuthTables();
    const left = await db().select().from(loginAttempts).where(like(loginAttempts.usernameLower, "v23auth_%"));
    expect(left.filter((x) => x.usernameLower === name)).toHaveLength(2);
    expect(left.filter((x) => x.usernameLower === "v23auth_nobody")).toHaveLength(1);

    // Signed in elsewhere: still listed, and marked. Getting in clears it.
    await db().insert(authTokens).values({ playerId: id, tokenHash: randomUUID(), expiresAt: at(-10) });
    expect((await signInTrouble()).find((x) => x.id === id)).toMatchObject({ tries: 2, signedIn: true });
    const { recordLoginAttempt } = await import("./rate-limit");
    await recordLoginAttempt(name, true);
    expect((await signInTrouble()).some((x) => x.id === id)).toBe(false);
  }, 30000);

  it("sign-ups: the switch, the daily limit under a race, one account per name, and no way off the site", async () => {
    const { registerAction } = await import("./actions");
    const { createAccount, signupState, SIGNUP_DAILY_LIMIT } = await import("./signups");
    const { setSignupsAction } = await import("@/app/admin/actions");
    const signUp = (name: string, extra: Record<string, string> = {}) => registerAction({}, form({
      username: name, pin: "2468", pinConfirm: "2468", gender: "male", ratingSource: "picker", skill: "beginner", ...extra }));
    const named = async (name: string) => (await db().select().from(players).where(eq(players.usernameLower, name)))[0];
    const [saved] = await db().select().from(settings).where(eq(settings.key, "signups_open"));
    const tag = id.slice(0, 6);
    try {
      await setSignupsAction(false);
      expect((await signupState(db())).status).toBe("closed");
      expect(await signUp(`v23auth_a${tag}`)).toMatchObject({ error: t("err.signupsClosed") });
      expect(await named(`v23auth_a${tag}`)).toBeUndefined();

      await setSignupsAction(true);
      await expect(signUp(`v23auth_a${tag}`, { next: "/s/abc" })).rejects.toThrow("redirect:/s/abc");
      const made = await named(`v23auth_a${tag}`);
      expect(made).toMatchObject({ role: "player", gender: "male" });
      expect(await db().select().from(ratingSeeds).where(eq(ratingSeeds.playerId, made.id)))
        .toMatchObject([{ source: "picker", createdBy: made.id }]);
      // Everything typed comes back except the PINs, so only those are typed again.
      expect(await signUp(`V23auth_A${tag}`)).toEqual({
        error: t("err.nameTaken"), field: "username", typed: { username: `V23auth_A${tag}`, dupr: "", reliability: "", skill: "beginner" } });
      expect(await signUp(`v23auth_z${tag}`, { ratingSource: "dupr", dupr: "4.125", reliability: "101" })).toEqual({
        error: t("err.reliabilityRange"), field: "reliability", typed: { username: `v23auth_z${tag}`, dupr: "4.125", reliability: "101", skill: "beginner" } });
      await expect(signUp(`v23auth_b${tag}`, { next: "//example.com" })).rejects.toThrow(/^redirect:\/$/);

      // One place left, three people at once: exactly one gets it.
      const { recent } = await signupState(db());
      expect(recent).toBeLessThan(SIGNUP_DAILY_LIMIT);
      const filler = Array.from({ length: SIGNUP_DAILY_LIMIT - 1 - recent }, (_, i) => `v23auth_f${i}_${tag}`);
      if (filler.length) await db().insert(players).values(filler.map((n) => ({ username: n, usernameLower: n, pinHash: "disabled-test-only" })));
      const race = await Promise.all(["c", "d", "e"].map((x) => createAccount(
        { username: `v23auth_${x}${tag}`, usernameLower: `v23auth_${x}${tag}`, pinHash: "disabled-test-only", gender: "male" },
        { rating: 3, declaredReliability: 0, source: "picker" })));
      expect(race.filter((r) => "playerId" in r)).toHaveLength(1);
      expect(race.filter((r) => "refused" in r && r.refused === "full")).toHaveLength(2);
      expect(await signUp(`v23auth_g${tag}`)).toMatchObject({ error: t("err.signupsFull") });

      const log = await db().select({ action: auditLog.action }).from(auditLog).where(and(eq(auditLog.actorId, id), like(auditLog.action, "signups.%")));
      expect(log.map((x) => x.action).sort()).toEqual(["signups.close", "signups.open"]);
    } finally {
      await db().delete(settings).where(eq(settings.key, "signups_open"));
      if (saved) await db().insert(settings).values(saved);
      await db().delete(players).where(and(like(players.usernameLower, "v23auth_%"), sql`${players.id} <> ${id}`));
    }
  }, 60000);
});
