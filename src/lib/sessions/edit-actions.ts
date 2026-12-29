"use server";

import { and, eq, sql } from "drizzle-orm";
import { inTransaction, lockSession } from "@/lib/db/transaction";
import { promote, resequence } from "./roster";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import type { FormState } from "@/lib/auth/types";
import { getDb } from "@/lib/db";
import { sessions, signups } from "@/lib/db/schema";
import { formatsFor, type OfferedFormat } from "./copy";
import { courtProblem, courtsFrom } from "./courts";
import { groupPairsFrom, playersIn } from "./lineup";
import { isTeamEvent, teamNamesFrom, teamNamesProblem } from "./versus";
import { canCreatePrivateSession } from "@/lib/auth/policy";
import { requireOrganizer } from "./guards";
import { getT } from "@/lib/i18n/server";
import { validMlpConfig } from "@/lib/mlp/rules";
import { validSwissConfig } from "@/lib/swiss/engine";

const str = (fd: FormData, key: string) => String(fd.get(key) ?? "").trim();

import { maxCourtsFor, PLAYERS_PER_COURT } from "./limits";

/**
 * Change a session's details — only while it hasn't started.
 *
 * Once play begins the courts and format are baked into matches that already
 * exist, so editing them would leave the schedule describing a session that no
 * longer matches. The status check is the enforcement; the UI hiding the button
 * is only a courtesy.
 */
export async function updateSessionAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const t = await getT();
  const db = getDb();

  const sessionId = str(formData, "sessionId");
  const { me } = await requireOrganizer(sessionId);

  const found = await db
    .select({ status: sessions.status, format: sessions.format })
    .from(sessions)
    .where(eq(sessions.id, sessionId))
    .limit(1);

  if (!found[0]) return { error: t("err.sessionGone") };
  if (found[0].status !== "open") {
    return { error: t("err.sessionStarted") };
  }

  const title = str(formData, "title");
  if (!title || title.length > 80) {
    return { error: t("err.titleRequired"), field: "title" };
  }

  const startsAt = new Date(str(formData, "startsAt"));
  if (Number.isNaN(startsAt.getTime())) {
    return { error: t("err.pickDateTime"), field: "startsAtLocal" };
  }

  const format = str(formData, "format") as OfferedFormat;
  if (!formatsFor(me, found[0].format).includes(format)) {
    return { error: t("err.pickFormat"), field: "format" };
  }
  const courtNames = courtsFrom(formData);
  const problem = courtProblem(courtNames, maxCourtsFor(format));
  if (problem) return { error: t(...problem), field: "courtNames" };

  // Fixed pairs on two teams: how many can play follows from the pairs.
  const groupPairs = format === "versus_pairs" ? groupPairsFrom(formData) : null;
  if (format === "versus_pairs" && !groupPairs) return { error: t("err.groupPairs"), field: "groupPairs" };

  // Lowering the cap below the confirmed roster would silently drop people.
  const [{ count }] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(signups)
    .where(and(eq(signups.sessionId, sessionId), eq(signups.state, "in")));

  const courtCount = courtNames.length;
  const seatCap = courtCount * PLAYERS_PER_COURT;
  const maxPlayers = groupPairs
    ? Math.max(playersIn(groupPairs), count)
    : Number(str(formData, "maxPlayers"));

  if (!groupPairs && (!Number.isInteger(maxPlayers) || maxPlayers < 4 || maxPlayers > seatCap)) {
    return {
      error: t.plural("err.maxPlayersRange", courtCount, {
        cap: seatCap,
        courts: courtCount,
      }),
      field: "maxPlayers",
    };
  }

  if (maxPlayers < count) {
    return {
      error: t("err.tooManyIn", { count }),
      field: "maxPlayers",
    };
  }

  if (format === "mlp" && !validMlpConfig(courtCount,maxPlayers)) return { error: t("mlp.error.setup") };
  if (format === "swiss" && !validSwissConfig(courtCount,maxPlayers)) return { error: t("swiss.error.setup") };

  const teamNames = isTeamEvent(format) ? teamNamesFrom(formData) : null;
  const badNames = teamNames && teamNamesProblem(teamNames);
  if (badNames) return { error: t(...badNames), field: "teamNames" };

  /*
   * Under the session lock, like every other roster write: raising the cap
   * frees places, and the people waiting for them should get them now rather
   * than when somebody else happens to drop out. The conditional UPDATE still
   * guards against a Start from another screen changing drawn courts.
   */
  const updated = await inTransaction(async (tx) => {
    await lockSession(tx, sessionId);
    const rows = await tx
      .update(sessions)
      .set({
        title,
        location: str(formData, "location") || null,
        startsAt,
        courtNames,
        courtCount,
        maxPlayers,
        format,
        teamNames,
        groupPairs,
        rated: formData.get("rated") !== null,
        // Only when the form had the box: without it, no tick says nothing.
        ...(formData.get("asksPrivate") !== null && canCreatePrivateSession(me)
          ? { isPrivate: formData.get("isPrivate") !== null }
          : {}),
        notes: str(formData, "notes") || null,
      })
      .where(and(eq(sessions.id, sessionId), eq(sessions.status, "open")))
      .returning({ id: sessions.id });
    if (rows.length) {
      await promote(tx, sessionId, maxPlayers);
      await resequence(tx, sessionId);
    }
    return rows;
  });
  if (!updated.length) return { error: t("err.sessionStarted") };

  revalidatePath(`/s/${sessionId}`);
  // The edit screen itself, or reopening it serves the values you just changed.
  revalidatePath(`/s/${sessionId}/edit`);
  revalidatePath(`/s/${sessionId}/play`);
  revalidatePath("/sessions");
  revalidatePath("/");
  redirect(`/s/${sessionId}`);
}
