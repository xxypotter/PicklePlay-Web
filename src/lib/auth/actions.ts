"use server";

import { eq } from "drizzle-orm";
import { redirect } from "next/navigation";
import { getDb } from "@/lib/db";
import { auditLog, players } from "@/lib/db/schema";
import { getT } from "@/lib/i18n/server";
import { RATING, SKILL_PICKER } from "@/lib/rating/constants";
import { recomputeAll } from "@/lib/rating/service";
import { safePath } from "@/lib/safe-path";
import { hashPin, validatePin, verifyPin } from "./pin";
import { requireLogin } from "./permissions";
import { recordLoginAttempt, reserveLoginAttempt } from "./rate-limit";
import { createSession, destroySession, isKnownDevice, renewSession, revokeAllSessions } from "./session";
import { createAccount, signupState } from "./signups";
import type { FormState } from "./types";
import { NAME_TAKEN_KEY, normalizeUsername, validateUsername } from "./username";

const str = (fd: FormData, key: string) => String(fd.get(key) ?? "").trim();

/** What a refused form gets back to fill these boxes with. Never name a PIN box here. */
const typedIn = (fd: FormData, ...boxes: string[]) =>
  Object.fromEntries(boxes.map((box) => [box, str(fd, box)]));

/**
 * Postgres unique-violation. The race we care about is two people claiming the
 * same name at once, where the database index is the only real arbiter.
 *
 * Drizzle wraps the driver error, so the pg code lives on `.cause` rather than
 * the top level — walk the chain instead of trusting either position.
 */
function isUniqueViolation(error: unknown): boolean {
  let current: unknown = error;
  for (let depth = 0; current != null && depth < 5; depth++) {
    if (
      typeof current === "object" &&
      "code" in current &&
      (current as { code: unknown }).code === "23505"
    ) {
      return true;
    }
    current = (current as { cause?: unknown }).cause;
  }
  return false;
}

export async function registerAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const refused = await register(formData);
  return { ...refused, typed: typedIn(formData, "username", "dupr", "reliability", "skill") };
}

/** Comes back only with a refusal; a new account is sent on its way signed in. */
async function register(formData: FormData): Promise<FormState> {
  const t = await getT();
  const refusals = { closed: t("err.signupsClosed"), full: t("err.signupsFull") };

  // A cheap look first, so a closed door costs no PIN hashing. createAccount decides.
  const { status } = await signupState(getDb());
  if (status !== "open") return { error: refusals[status] };

  const nameResult = validateUsername(str(formData, "username"));
  if (!nameResult.ok) return { error: t(nameResult.error), field: "username" };

  // Play is always mixed; this only decides which ranking table they land in.
  const gender = str(formData, "gender");
  if (gender !== "male" && gender !== "female" && gender !== "unspecified") {
    return { error: t("err.pickGender"), field: "gender" };
  }

  const pin = str(formData, "pin");
  const pinResult = validatePin(pin);
  if (!pinResult.ok) return { error: t(pinResult.error), field: "pin" };
  if (pin !== str(formData, "pinConfirm")) {
    return { error: t("err.pinMismatch"), field: "pinConfirm" };
  }

  // Starting rating: a real DUPR if they have one, otherwise the skill picker.
  let rating: number;
  let declaredReliability = 0;
  let source: "dupr" | "picker";

  if (str(formData, "ratingSource") === "dupr") {
    source = "dupr";
    rating = Number(str(formData, "dupr"));
    declaredReliability = Number(str(formData, "reliability") || "0");

    if (!Number.isFinite(rating) || rating < RATING.MIN || rating > RATING.MAX) {
      return {
        error: t("err.duprRange", { min: RATING.MIN, max: RATING.MAX }),
        field: "dupr",
      };
    }
    if (!Number.isFinite(declaredReliability) || declaredReliability < 0 || declaredReliability > 100) {
      return { error: t("err.reliabilityRange"), field: "reliability" };
    }
  } else {
    source = "picker";
    const choice = SKILL_PICKER.find((s) => s.key === str(formData, "skill"));
    if (!choice) return { error: t("err.pickSkill"), field: "skill" };
    rating = choice.rating;
  }

  let playerId: string;

  try {
    const made = await createAccount(
      { username: nameResult.username, usernameLower: nameResult.normalized, pinHash: await hashPin(pin), gender },
      { rating, declaredReliability, source },
    );
    if ("refused" in made) return { error: refusals[made.refused] };
    playerId = made.playerId;
  } catch (e) {
    if (isUniqueViolation(e)) return { error: t(NAME_TAKEN_KEY), field: "username" };
    throw e;
  }

  await recomputeAll();
  await createSession(playerId);

  // Someone arriving from a shared session link wants that session, not home.
  redirect(safePath(str(formData, "next")));
}

export async function loginAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const refused = await login(formData);
  return { ...refused, typed: typedIn(formData, "username") };
}

/** Comes back only with a refusal, like register. */
async function login(formData: FormData): Promise<FormState> {
  const t = await getT();
  const normalized = normalizeUsername(str(formData, "username"));
  const pin = str(formData, "pin");

  if (!normalized || !pin) {
    return { error: t("err.enterNamePin"), field: "username" };
  }

  const rows = await getDb()
    .select({ id: players.id, pinHash: players.pinHash, active: players.active })
    .from(players)
    .where(eq(players.usernameLower, normalized))
    .limit(1);

  const player = rows[0];

  /*
   * Reserve the attempt (recorded as a failure) before checking the PIN, so a
   * burst of simultaneous requests cannot all slip under the limits. A phone
   * that has signed in as this player before skips the group-wide budget; see
   * rate-limit.ts.
   */
  const known = player ? await isKnownDevice(player.id) : false;
  const reserved = await reserveLoginAttempt(normalized, { groupCheck: !known });
  if (!reserved.ok) {
    if (reserved.reason === "busy") return { error: t("err.signInBusy"), field: "busy" };
    const minutes = reserved.retryAfterMinutes;
    return { error: t.plural("err.tooManyAttempts", minutes, { minutes }), field: "pin" };
  }

  // Hash even when the user doesn't exist, so response time doesn't reveal
  // which names are registered.
  const ok = player
    ? await verifyPin(pin, player.pinHash)
    : await verifyPin(pin, await hashPin("000000")).then(() => false);

  // The reservation already stands as the failure; a correct PIN clears it.
  if (ok && player?.active) await recordLoginAttempt(normalized, true);

  if (!player || !ok) return { error: t("err.badLogin"), field: "pin" };
  if (!player.active) return { error: t("err.inactive"), field: "username" };

  await createSession(player.id);
  redirect(safePath(str(formData, "next")));
}

/**
 * Change your own PIN (v2.3). Until now only an admin could set one, so the
 * temporary PIN an admin chose became permanent.
 *
 * The current PIN is required, and a wrong one counts as a failed sign-in
 * against the same limits as the login form, so this is not a side door for
 * guessing. Other phones signed in as you are signed out; this one stays in.
 */
export async function changePinAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const me = await requireLogin();
  const t = await getT(me.locale);
  const name = normalizeUsername(me.username);

  const next = str(formData, "newPin");
  const valid = validatePin(next);
  if (!valid.ok) return { error: t(valid.error), field: "newPin" };
  if (next !== str(formData, "newPinConfirm")) return { error: t("err.pinMismatch"), field: "newPinConfirm" };

  // Same five-tries limit as signing in, reserved before the check. No group
  // budget: a signed-in session is not something a guesser has.
  const reserved = await reserveLoginAttempt(name, { groupCheck: false });
  if (!reserved.ok) {
    const minutes = reserved.retryAfterMinutes;
    return { error: t.plural("err.tooManyAttempts", minutes, { minutes }), field: "currentPin" };
  }

  const db = getDb();
  const [row] = await db.select({ pinHash: players.pinHash }).from(players).where(eq(players.id, me.id)).limit(1);
  if (!row || !(await verifyPin(str(formData, "currentPin"), row.pinHash))) {
    return { error: t("err.currentPinWrong"), field: "currentPin" };
  }

  await db.update(players).set({ pinHash: await hashPin(next) }).where(eq(players.id, me.id));
  // Proved who they are: clear any failures, as a successful sign-in does.
  await recordLoginAttempt(name, true);
  await revokeAllSessions(me.id);
  await createSession(me.id);
  await db.insert(auditLog).values({
    actorId: me.id,
    action: "player.change_pin",
    targetType: "player",
    targetId: me.id,
    detail: me.username,
  });
  return { ok: t("pin.changed") };
}

/** Called by SessionRenewer; extends only the caller's own valid sign-in. */
export async function renewSessionAction(): Promise<void> {
  await renewSession();
}

export async function logoutAction(): Promise<void> {
  await destroySession();
  redirect("/login");
}
