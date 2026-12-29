/**
 * What changed, in the players' words.
 *
 * Written for the group, not for us: each line says what someone will notice,
 * not which module moved. Newest first, and the top entry's `version` is what
 * the Me screen shows.
 *
 * Entries are dictionary keys rather than text so the notes read in whatever
 * language the player chose — a changelog nobody in the group can read is
 * worse than none.
 */
import type { DictKey } from "@/lib/i18n/dictionaries/en";

export interface Release {
  version: string;
  /** ISO date, for display only. */
  date: string;
  notes: DictKey[];
}

export const RELEASES: Release[] = [
  { version: "2.6", date: "2026-12-28", notes: ["notes.v26.versus", "notes.v26.pairs", "notes.v26.linkTime"] },
  { version: "2.5", date: "2026-12-27", notes: ["notes.v25.hideScored", "notes.v25.courts"] },
  { version: "2.4", date: "2026-12-15", notes: ["notes.v24.opponent", "notes.v24.thanks", "notes.v24.regular"] },
  { version: "2.3", date: "2026-11-22", notes: ["notes.v23.names", "notes.v23.coed", "notes.v23.signin", "notes.v23.pin", "notes.v23.rankings"] },
  { version: "2.1", date: "2026-10-30", notes: ["notes.v21.rankings"] },
  { version: "2.0", date: "2026-10-23", notes: ["notes.v20.errors", "notes.v20.career", "notes.v20.reliability", "notes.v20.reseed", "notes.v20.waitlist", "notes.v20.fixed"] },
  { version: "1.9", date: "2026-10-05", notes: ["notes.v19.swiss", "notes.v19.formats"] },
  { version: "1.8", date: "2026-10-04", notes: ["notes.v18.mlpMixed", "notes.v18.mlpDraws", "notes.v18.hideScored", "notes.v18.mlpCourts", "notes.v18.youNamed", "notes.v18.formats"] },
  { version: "1.7", date: "2026-09-27", notes: ["notes.v17.mlp", "notes.v17.mlpLineups", "notes.v17.mlpScores", "notes.v17.mlpBronze", "notes.v17.playerSearch", "notes.v17.backToSetup", "notes.v17.copyPlayers", "notes.v17.fixed", "notes.v17.gender", "notes.v17.safety"] },
  {
    version: "1.6",
    date: "2026-09-21",
    notes: ["notes.v16.record", "notes.v16.rating", "notes.v16.copySession", "notes.v16.signup"],
  },
  {
    version: "1.5",
    date: "2026-09-12",
    notes: [
      "notes.v15.manualRound",
      "notes.v15.medalCustom",
      "notes.v15.teamStandings",
      "notes.v15.bracket",
      "notes.v15.fixedDraw",
    ],
  },
  {
    version: "1.4",
    date: "2026-08-30",
    notes: [
      "notes.v14.rebuild",
      "notes.v14.medal",
      "notes.v14.genderBalance",
      "notes.v14.firstNight",
      "notes.v14.floor",
    ],
  },
  {
    version: "1.3",
    date: "2026-08-25",
    notes: ["notes.v13.genderMode", "notes.v13.void", "notes.v13.autoClose"],
  },
  {
    version: "1.2",
    date: "2026-08-15",
    notes: [
      "notes.v12.fixedPartners",
      "notes.v12.balanced",
      "notes.v12.liveRefresh",
      "notes.v12.opponents",
      "notes.v12.reliability",
    ],
  },
  {
    version: "1.1",
    date: "2026-08-10",
    notes: [
      "notes.v11.share",
      "notes.v11.filter",
      "notes.v11.roundRobin",
      "notes.v11.rating",
      "notes.v11.startingRating",
      "notes.v11.perMatch",
      "notes.v11.roster",
      "notes.v11.sorting",
      "notes.v11.halfLife",
      "notes.v11.howItWorks",
    ],
  },
  {
    version: "1.0",
    date: "2026-08-01",
    notes: ["notes.v10.initial"],
  },
];

export const CURRENT_VERSION = RELEASES[0].version;
