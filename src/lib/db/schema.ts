/**
 * PicklePlay database schema — SPEC.md §7.
 *
 * The load-bearing idea: `matches` and `ratingSeeds` are the ONLY source of
 * truth. `ratingEvents` and `playerStats` are caches, rebuilt by replaying the
 * timeline through the rating engine (§5.6). Never hand-edit them, and never
 * read a rating from anywhere else.
 *
 * Doubles only — every match has exactly four players.
 */
import {
  boolean,
  doublePrecision,
  index,
  integer,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

/**
 * Role hierarchy (SPEC.md §3):
 *   superadmin — owners; only this role can promote/demote admins.
 *   admin      — creates sessions, edits matches.
 *   player     — RSVPs and records their own matches.
 *
 * "organizer" was folded into "admin": the group is small enough that a second
 * tier of session-runner earned nothing and just made permission checks lie.
 */
/**
 * Gender supports rankings, the gender-balanced draw restriction, and Mini
 * MLP profiles. Mini MLP lineup slots accept any gender, including unspecified.
 */
export const genderEnum = pgEnum("gender", ["male", "female", "unspecified"]);

export const roleEnum = pgEnum("role", ["player", "admin", "superadmin"]);
export const signupStateEnum = pgEnum("signup_state", ["in", "waitlist", "out"]);
export const sessionStatusEnum = pgEnum("session_status", ["draft", "open", "live", "closed"]);
export const roundStateEnum = pgEnum("round_state", ["pending", "active", "done"]);

/**
 * What a round is for.
 *
 * Everything is `robin` unless a fixed-partner night ends with a medal round,
 * where the bracket needs to be told apart from the round robin that seeded it:
 * seeding reads `robin` results only, so a semi-final can't reorder the seeds
 * that produced it.
 */
export const roundStageEnum = pgEnum("round_stage", ["robin", "semifinal", "final"]);
export const matchStatusEnum = pgEnum("match_status", ["scheduled", "completed", "void"]);
export const seedSourceEnum = pgEnum("seed_source", ["dupr", "picker", "admin"]);
/**
 * "king", "social" and "manual" are retired but kept in the type: removing an
 * enum value means recreating the type, and old sessions still reference them.
 * Only formats offered by the session form are reachable for new sessions.
 */
export const formatEnum = pgEnum("session_format", [
  "balanced",
  "fixed",
  "king",
  "social",
  "manual",
  "regular",
  "custom",
  "gender",
  "mlp",
  "swiss",
  "opponent",
  "versus",
  "versus_pairs",
]);

// ---------------------------------------------------------------------------
// People
// ---------------------------------------------------------------------------

export const players = pgTable(
  "players",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** As typed at registration — preserved for display. */
    username: text("username").notNull(),
    /** Lowercased form; this is what uniqueness is enforced on (§4.1). */
    usernameLower: text("username_lower").notNull(),
    displayName: text("display_name"),
    /** scrypt hash, see lib/auth/pin.ts. Never leaves the server. */
    pinHash: text("pin_hash").notNull(),
    role: roleEnum("role").notNull().default("player"),
    gender: genderEnum("gender").notNull().default("unspecified"),
    /**
     * Either `preset:N` for one of the built-in tiles or a small data URL from
     * an upload. Null means fall back to a colour derived from the username, so
     * everyone has a distinct avatar without anyone having to choose one.
     */
    avatar: text("avatar"),
    /**
     * Chosen language, so it follows the player to a new phone. Nullable
     * because "never chose" is different from "chose English" — only the first
     * lets the browser's own preference decide.
     */
    locale: text("locale"),
    // v2.0 removed the "record from elsewhere" (imported_matches/wins/at):
    // every game that counts here was played here, rated or casual.
    active: boolean("active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("players_username_lower_idx").on(t.usernameLower)],
);

/** Login sessions. Opaque random token in an HttpOnly cookie; revocable. */
export const authTokens = pgTable(
  "auth_tokens",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** SHA-256 of the cookie value, so a database leak yields no live sessions. */
    tokenHash: text("token_hash").notNull(),
    playerId: uuid("player_id")
      .notNull()
      .references(() => players.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  },
  (t) => [
    uniqueIndex("auth_tokens_hash_idx").on(t.tokenHash),
    index("auth_tokens_player_idx").on(t.playerId),
  ],
);

/** Login attempt log, backing the rate limit that makes a 4-digit PIN safe (§9). */
export const loginAttempts = pgTable(
  "login_attempts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    usernameLower: text("username_lower").notNull(),
    succeeded: boolean("succeeded").notNull(),
    attemptedAt: timestamp("attempted_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("login_attempts_lookup_idx").on(t.usernameLower, t.attemptedAt)],
);

// ---------------------------------------------------------------------------
// Ratings — source of truth
// ---------------------------------------------------------------------------

/** The signup seed and every monthly re-seed (§5.7, §5.8). Append-only. */
export const ratingSeeds = pgTable(
  "rating_seeds",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    playerId: uuid("player_id")
      .notNull()
      .references(() => players.id, { onDelete: "cascade" }),
    rating: doublePrecision("rating").notNull(),
    /** Declared reliability 0-100. Converts to imported evidence (§5.7). */
    declaredReliability: doublePrecision("declared_reliability").notNull().default(0),
    source: seedSourceEnum("source").notNull(),
    /** Where this seed sits in history — drives the 30-day cooldown. */
    effectiveAt: timestamp("effective_at", { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid("created_by").references(() => players.id, { onDelete: "set null" }),
    note: text("note"),
  },
  (t) => [index("rating_seeds_player_idx").on(t.playerId, t.effectiveAt)],
);

// ---------------------------------------------------------------------------
// Play sessions
// ---------------------------------------------------------------------------

export const sessions = pgTable(
  "sessions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    title: text("title").notNull(),
    location: text("location"),
    startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
    /**
     * The actual court names or numbers, e.g. ["3","4"] or ["Center","North"].
     * Knowing you're on court 7 is what a player needs; a bare count leaves the
     * organizer shouting "which court?" all night. Length is the court count.
     */
    courtNames: text("court_names").array().notNull().default(["1", "2"]),
    /** Always courtNames.length; kept as a column so queries can filter on it. */
    courtCount: integer("court_count").notNull().default(2),
    maxPlayers: integer("max_players").notNull().default(16),
    format: formatEnum("format").notNull().default("balanced"),
    /** Mini MLP only: choose mixed opponents per encounter, never new partners. */
    mlpRandomMixed: boolean("mlp_random_mixed").notNull().default(false),
    /** Swiss only: whether round 1 was seeded by pair rating (else random). */
    swissSeeded: boolean("swiss_seeded").notNull().default(false),
    /**
     * Team vs team only: what the two teams are called, team 1 first. A blank one
     * shows as "Team 1" or "Team 2" in the reader's own language.
     */
    teamNames: text("team_names").array(),
    /**
     * Team vs team with fixed pairs only: how many pairs each team has in Group A
     * and, if there is one, in Group B. {4,6} is ten pairs a side.
     */
    groupPairs: integer("group_pairs").array(),
    /** False for a casual night that shouldn't touch anyone's rating. */
    rated: boolean("rated").notNull().default(true),
    /**
     * Hidden from the session lists for anyone not playing in it.
     *
     * Only affects the Upcoming and History listings and direct access to the
     * session page. Ratings, records and the rankings are untouched: a private
     * night still counts, and a player's own history still shows every match
     * they played, so this hides an event rather than falsifying a record.
     */
    isPrivate: boolean("is_private").notNull().default(false),
    status: sessionStatusEnum("status").notNull().default("open"),
    notes: text("notes"),
    createdBy: uuid("created_by").references(() => players.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("sessions_starts_at_idx").on(t.startsAt)],
);

export const signups = pgTable(
  "signups",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sessionId: uuid("session_id")
      .notNull()
      .references(() => sessions.id, { onDelete: "cascade" }),
    playerId: uuid("player_id")
      .notNull()
      .references(() => players.id, { onDelete: "cascade" }),
    state: signupStateEnum("state").notNull().default("in"),
    /** Position in the waitlist queue; null when state is not 'waitlist'. */
    waitlistPos: integer("waitlist_pos"),
    /**
     * True when an organizer put them on the roster rather than them RSVPing.
     * Drives a clearer prompt — "you've been added, tap here if you can't make
     * it" reads very differently from "you're in" when you never signed up.
     */
    addedByOrganizer: boolean("added_by_organizer").notNull().default(false),
    /**
     * Set on game day — RSVP'd is not the same as showed up. Defaults to true
     * so the organizer only has to uncheck no-shows, rather than tick twelve
     * boxes for a group that mostly turns up.
     */
    attended: boolean("attended").notNull().default(true),
    /**
     * Who this player is fixed with, for a fixed-partner session.
     *
     * Stored on the signup rather than in a pairs table because a player can
     * only have one partner per session, which the column makes structural
     * rather than something a check has to remember. Both rows point at each
     * other; the actions that set it always write the pair together.
     */
    partnerId: uuid("partner_id").references(() => players.id, { onDelete: "set null" }),
    /** Team vs team only: 1 or 2, or null until the organizer has picked. */
    side: integer("side").$type<1 | 2>(),
    /**
     * With fixed pairs also where in the team: group 1 or 2, and a seat in it.
     * Seats 1 and 2 are that group's first pair, 3 and 4 its second. One seat holds
     * one player (see the index), so a pair can never end up with three.
     */
    groupNo: integer("group_no"),
    seatNo: integer("seat_no"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("signups_session_player_idx").on(t.sessionId, t.playerId),
    uniqueIndex("signups_seat_idx").on(t.sessionId, t.side, t.groupNo, t.seatNo),
  ],
);

export const rounds = pgTable(
  "rounds",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sessionId: uuid("session_id")
      .notNull()
      .references(() => sessions.id, { onDelete: "cascade" }),
    index: integer("index").notNull(),
    state: roundStateEnum("state").notNull().default("pending"),
    stage: roundStageEnum("stage").notNull().default("robin"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("rounds_session_index_idx").on(t.sessionId, t.index)],
);

/** Mini MLP: four named, fixed lineups per squad, with no gender constraints.
 * Mixed pairs remain m1+w1 / m2+w2. Nullable opening fields preserve old draws. */
export const mlpTeams = pgTable("mlp_teams", {
  id: uuid("id").primaryKey().defaultRandom(),
  sessionId: uuid("session_id").notNull().references(() => sessions.id, { onDelete: "cascade" }),
  slot: integer("slot").notNull(),
  name: text("name").notNull(),
  m1: uuid("m1").notNull().references(() => players.id),
  m2: uuid("m2").notNull().references(() => players.id),
  w1: uuid("w1").notNull().references(() => players.id),
  w2: uuid("w2").notNull().references(() => players.id),
  women1: uuid("women1").references(() => players.id),
  women2: uuid("women2").references(() => players.id),
  men1: uuid("men1").references(() => players.id),
  men2: uuid("men2").references(() => players.id),
}, (t) => [uniqueIndex("mlp_teams_session_slot_idx").on(t.sessionId, t.slot)]);

/** Four individual games decide one team encounter. No aggregate rating event. */
export const mlpTies = pgTable("mlp_ties", {
  id: uuid("id").primaryKey().defaultRandom(),
  sessionId: uuid("session_id").notNull().references(() => sessions.id, { onDelete: "cascade" }),
  stage: roundStageEnum("stage").notNull().default("robin"),
  index: integer("index").notNull(),
  block: integer("block").notNull(),
  teamAId: uuid("team_a_id").notNull().references(() => mlpTeams.id),
  teamBId: uuid("team_b_id").notNull().references(() => mlpTeams.id),
  /** A1 vs B2 and A2 vs B1; chosen once when this encounter is drawn. */
  mixedCrossed: boolean("mixed_crossed").notNull().default(false),
  // Read only for 2–2 with equal total points; cleared on any score change.
  tiebreakWinner: uuid("tiebreak_winner").references(() => mlpTeams.id),
  /** Optional explanation for an exact tie or organizer override. */
  decisionNote: text("decision_note"),
}, (t) => [uniqueIndex("mlp_ties_session_index_idx").on(t.sessionId, t.index)]);

/**
 * A doubles match. Source of truth for every rating in the system.
 *
 * Voided matches are kept, not deleted, so the history stays auditable — the
 * recompute simply skips anything that isn't 'completed'.
 */
export const matches = pgTable(
  "matches",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sessionId: uuid("session_id").references(() => sessions.id, { onDelete: "cascade" }),
    roundId: uuid("round_id").references(() => rounds.id, { onDelete: "set null" }),
    courtNo: integer("court_no"),
    mlpTieId: uuid("mlp_tie_id").references(() => mlpTies.id, { onDelete: "cascade" }),
    /** women | men | mixed1 | mixed2; null for every older format. */
    mlpGame: text("mlp_game"),
    /**
     * Team vs team with fixed pairs: "A1-A3" is team 1's A1 against team 2's A3.
     * Kept with the game, so it still counts for that pair after a substitute has
     * taken somebody's seat.
     */
    pairGame: text("pair_game"),

    /** In team vs team, a1 and a2 are always from team 1 and b1 and b2 from team 2. */
    a1: uuid("a1").notNull().references(() => players.id),
    a2: uuid("a2").notNull().references(() => players.id),
    b1: uuid("b1").notNull().references(() => players.id),
    b2: uuid("b2").notNull().references(() => players.id),

    scoreA: integer("score_a"),
    scoreB: integer("score_b"),
    status: matchStatusEnum("status").notNull().default("scheduled"),

    enteredBy: uuid("entered_by").references(() => players.id, { onDelete: "set null" }),
    playedAt: timestamp("played_at", { withTimezone: true }).notNull().defaultNow(),
    editedAt: timestamp("edited_at", { withTimezone: true }),
  },
  (t) => [
    index("matches_played_at_idx").on(t.playedAt),
    index("matches_session_idx").on(t.sessionId),
    uniqueIndex("matches_mlp_game_idx").on(t.mlpTieId, t.mlpGame),
  ],
);

/**
 * Swiss: the pair that sat out a round, which counts as a win for them.
 *
 * A bye is not a match — there is no opponent and no score — so it can't live
 * in `matches`, and it must be stored rather than inferred: a pair missing from
 * a round could otherwise just as well be a mistake. One per round at most.
 * Cascades with its round, so discarding a round or going back to setup
 * leaves nothing behind.
 */
export const swissByes = pgTable("swiss_byes", {
  id: uuid("id").primaryKey().defaultRandom(),
  sessionId: uuid("session_id").notNull().references(() => sessions.id, { onDelete: "cascade" }),
  roundId: uuid("round_id").notNull().references(() => rounds.id, { onDelete: "cascade" }),
  player1: uuid("player1").notNull().references(() => players.id, { onDelete: "cascade" }),
  player2: uuid("player2").notNull().references(() => players.id, { onDelete: "cascade" }),
}, (t) => [uniqueIndex("swiss_byes_round_idx").on(t.roundId)]);

/**
 * Swiss playoffs: what each playoff game decides.
 *
 * Fixed-partner medal rounds read their meaning from court order, but a Swiss
 * night plays placement games for every group of four — and more games than
 * courts — so the role is stored. `kind`: semi (group of four, first wave),
 * place (decides `place` and `place`+1), series (two games between the same
 * two pairs for `place`/`place`+1), ladder (the last three pairs on an odd
 * night). `leg` orders the two series or ladder games.
 */
export const swissPlayoffGames = pgTable("swiss_playoff_games", {
  matchId: uuid("match_id").primaryKey().references(() => matches.id, { onDelete: "cascade" }),
  sessionId: uuid("session_id").notNull().references(() => sessions.id, { onDelete: "cascade" }),
  kind: text("kind").notNull(),
  place: integer("place").notNull(),
  leg: integer("leg").notNull().default(1),
});

// ---------------------------------------------------------------------------
// Derived caches — rebuilt wholesale by the recompute. Do not hand-edit.
// ---------------------------------------------------------------------------

export const ratingEvents = pgTable(
  "rating_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    matchId: uuid("match_id")
      .notNull()
      .references(() => matches.id, { onDelete: "cascade" }),
    playerId: uuid("player_id")
      .notNull()
      .references(() => players.id, { onDelete: "cascade" }),
    ratingBefore: doublePrecision("rating_before").notNull(),
    ratingAfter: doublePrecision("rating_after").notNull(),
    delta: doublePrecision("delta").notNull(),
    k: doublePrecision("k").notNull(),
    surprise: doublePrecision("surprise").notNull(),
    reliabilityAtTime: doublePrecision("reliability_at_time").notNull(),
  },
  (t) => [
    uniqueIndex("rating_events_match_player_idx").on(t.matchId, t.playerId),
    index("rating_events_player_idx").on(t.playerId),
  ],
);

export const playerStats = pgTable("player_stats", {
  playerId: uuid("player_id")
    .primaryKey()
    .references(() => players.id, { onDelete: "cascade" }),
  rating: doublePrecision("rating").notNull(),
  peakRating: doublePrecision("peak_rating").notNull(),
  reliability: doublePrecision("reliability").notNull(),
  halfLife: doublePrecision("half_life").notNull(),
  localMatches: integer("local_matches").notNull().default(0),
  wins: integer("wins").notNull().default(0),
  losses: integer("losses").notNull().default(0),
  pointsFor: integer("points_for").notNull().default(0),
  pointsAgainst: integer("points_against").notNull().default(0),
  streak: integer("streak").notNull().default(0),
  provisional: boolean("provisional").notNull().default(true),
  selfDeclared: boolean("self_declared").notNull().default(true),
  lastPlayedAt: timestamp("last_played_at", { withTimezone: true }),
  recomputedAt: timestamp("recomputed_at", { withTimezone: true }).notNull().defaultNow(),
  /*
   * Rankings (v2.3, display only): evidence earned here as decayed totals at
   * evidence_at (the replay's timeline end), and whether the player was listed
   * there under the enter-60% / hold-50% rule. rating/listing.ts evaluates
   * them at view time. evidence_at is null until the first recompute that
   * knows about them; Rankings falls back to the old rule for such rows.
   */
  evidencePartners: doublePrecision("evidence_partners").notNull().default(0),
  evidenceTeams: doublePrecision("evidence_teams").notNull().default(0),
  evidenceVolume: doublePrecision("evidence_volume").notNull().default(0),
  evidenceAt: timestamp("evidence_at", { withTimezone: true }),
  rankHold: boolean("rank_hold").notNull().default(false),
});

/**
 * Small key/value store for things an admin changes at runtime. It held the
 * group invite code until sign-up was opened on 2026-11-28; that row may still
 * exist but nothing reads it. Kept (no migration) for the next such setting.
 */
export const settings = pgTable("settings", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  updatedBy: uuid("updated_by").references(() => players.id, { onDelete: "set null" }),
});

/** Every admin edit, void, PIN reset, and recompute trigger (§7). */
export const auditLog = pgTable(
  "audit_log",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    actorId: uuid("actor_id").references(() => players.id, { onDelete: "set null" }),
    action: text("action").notNull(),
    targetType: text("target_type"),
    targetId: uuid("target_id"),
    detail: text("detail"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("audit_log_created_idx").on(t.createdAt)],
);
