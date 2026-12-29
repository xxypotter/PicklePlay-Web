# Xupr — shared project map

Read WORKLOG.md for the active task and verified release status. Both Codex and
Claude Code use AGENTS.md. Code and tests take precedence over the older SPEC.md.

## Stack and deployment

Next.js 16.5.3 App Router, React 19, TypeScript, Tailwind 4, Drizzle and Neon
Postgres. Public app: https://pickle-play-web.vercel.app/ . Git remote:
https://github.com/xxypotter/PicklePlay-Web . Production follows main on Vercel;
verify deployment after pushing, not just that git accepted the commit.
Product version comes from src/lib/release-notes.ts, not package.json.

Development DB: pickleplay_dev. Production DB: neondb. Never print connection
strings. Local .env.local holds separate URLs; db:migrate targets development,
db:migrate:prod uses DATABASE_URL_PROD_UNPOOLED. Additive migrations go out before
the code that depends on them, after backup and development validation.

## Product and source map

- Mobile doubles organizer: regular, balanced, gender-balanced, fixed partners,
  custom rounds, and Mini MLP (v1.8): 4/5/6 teams of four, 4–6 courts, any
  gender mix, four organizer-selected category lineups per squad (women, men,
  mixed 1, mixed 2), locked for the session. Team count is session capacity / 4.
  Historical m/w columns store mixed pairs; women1/2 and men1/2 store opening
  pairs. These category names do not impose player-gender restrictions.
  Top four play semifinals, then gold and bronze side by side (no extra time).
  Six-team RR: 16/12/10 waves on 4/5/6 courts, respectively. Five courts give
  every team one sequential four-game encounter on court 5; every player rests
  two waves. Four/five teams use four active courts. Planner: lib/mlp/schedule.ts.
  Setup labels players F/M.
  Mixed opponents default to matching pair numbers. Optional random mode flips
  aligned/crossed once per encounter, including playoffs; all partners stay fixed.
  Migration 0017: sessions.mlp_random_mixed and mlp_ties.mixed_crossed default
  false. Generated match participants persist; never reroll on refresh. Copy and
  Back to setup keep the mode. Setup edits lock after schedule creation.
  Exact RR ties automatically draw (2–2 games and equal total points); standings
  use W–L–D, win 2/draw 1/loss 0 points. Organizer/superadmin can override with
  a DreamBreaker winner and note in management. Playoffs require a winner.
  Result notes: mlp_ties.decision_note (0016); no stored draw flag. Downstream
  playoffs lock outcomes, not notes. Score changes clear override and note.
- Swiss (v1.9): fixed pairs, 6–12 pairs on 4–6 courts. Rounds drawn one at a
  time by record (CS-style high v low, no rematch, one-round look-ahead), round
  1 seeded by rating or random, byes count as wins. Playoffs: every group of
  four plays semis then placement games; remainders play a two-game series or
  a ladder of three. Pure rules: src/lib/swiss/engine.ts; actions, history,
  guards, view; UI src/components/swiss/. Migration 0018: format value,
  sessions.swiss_seeded, swiss_byes, swiss_playoff_games. PORT.md §4.8.
- v2.0 (2026-10-23): refusals from every action are shown under the button
  (components/useServerAction.tsx) plus app/error.tsx; raising a cap promotes
  the waitlist (sessions/roster.ts shared helpers); fixed partners needs two
  pairs before building; Swiss shows a locked notice after round 1; backup
  schema 3 includes the Swiss tables; weekly cron prunes expired auth tokens
  and week-old login attempts (auth/housekeeping.ts). Career counts (played,
  won) are every scored game here, rated or casual, from profile/queries.ts;
  the "record from elsewhere" import and players.imported_* were removed
  (migration 0019). Rating: declared reliability floors fade (90-day half-life,
  epoch 2026-10-23, TUNING_V1_4 keeps the permanent floor for earlier
  matches); a self re-seed may carry DUPR reliability, capped at 60%.
  Full recompute on every score is fine until roughly 5,000 matches (695 at
  v2.0); revisit with an incremental replay after that.
- v2.1 (2026-10-30): Rankings list established ratings only (reliability ≥
  60%), with a count of players still settling and a card telling a
  provisional viewer their own reliability. app/leaderboard/page.tsx; PORT §10.
- 2026-11-07 (no release note, version stays 2.1): any 4–6 digit PIN is
  accepted everywhere — the "too easy to guess" rule is gone (auth/pin.ts
  validatePin); an admin PIN reset clears the player's login attempts and
  reports success or refusal under the row (admin/RosterCard.tsx ResetPinForm).
- v2.3 (2026-11-22): Matchups marks the viewer by colour instead of "You
  (name)"; score cards list one player per line (app/s/[id]/MatchCard.tsx
  Side), so a partner's name is no longer truncated. Filter chip and
  Standings show the name too; common.youNamed, schedule.filterYou and
  common.me removed.
- v2.3, continued (2026-11-22, folded in at the owner's request rather than
  numbered 2.4): the regular round robin kept two men off two women until
  2026-12-26. Sign-ins slide (auth/
  session.ts renewSession + components/SessionRenewer.tsx); Change PIN on Me
  (auth/actions.ts changePinAction); login says "Username" with a forgotten-
  PIN hint; group-wide failed sign-in cap (auth/rate-limit.ts
  checkGlobalLoginRate). Rankings list by reliability earned here, evaluated
  at view time with an enter-60/hold-50 rule (rating/listing.ts; engine
  outputs evidence totals and rank_hold; player_stats.evidence_*, migration
  0020). PORT §10 and §auth.
- 2026-11-28: the app is called Xupr (was PicklePlay) — app.name,
  common.rating ("Xupr Rating"), manifest name, share-card alt text and two
  release notes. Internal names stay: package, repo, database names
  (pickleplay_dev / neondb), cookies (pp_*), the Vercel domain
  pickle-play-web.vercel.app. "xupr" is a reserved username.
- 2026-11-28 (no version bump, no release note): sign-up is open — the
  invite code, its admin card, rotate action, permission checks and strings
  were removed (src/lib/invite.ts and admin/InviteCard.tsx deleted). The old
  settings row is left unused; no migration.
- v2.4 (2026-12-15): "Partner once, face twice", contributed by Alec
  (18birdies) as GitHub PR #1 (originally "Opponent balanced round robin"):
  format `opponent` (migration 0021, additive enum value). Partner everyone
  once and face everyone twice (whist tournament) whenever n ≡ 0/1 mod 4 and
  the design fits 20 rounds. Planner matchmaking/opponent.ts, suggestion plan.ts
  planOpponentRounds, wired in service.ts. PORT §4.9.
- v2.4, formats settled by the owner (2026-12-26, same version): the regular
  round robin has one rule, partner with everyone once, and random opponents
  (matchmaking/regular.ts; PORT §4.1). This replaces the v2.3 men/women rule
  there. "Partner once, face twice" never lets anyone face the same player more
  than twice, on mixed nights too (the exception: a rebuild after the group has
  grown or shrunk). Only gender balanced has a rule about gender; opponent.ts
  coedSeats just picks between equally good seatings. Don't add a rule to a
  format that its name doesn't state. How many rounds a promise can last is
  plan.ts roundsLeft; the play screen shows it.
- v2.4, continued (2026-12-24, same version at the owner's request): sign-ups
  have a daily limit and a superadmin switch (auth/signups.ts, settings row
  signups_open). Admin lists players who can't
  sign in (auth/signin-trouble.ts); failed attempts are kept 30 days for real
  usernames. Any path taken from a URL goes through lib/safe-path.ts.
- v2.5 (2026-12-27): "Hide scored matches" on Matchups stays checked for that
  player for the rest of the session (sessions/hide-scored.ts: one cookie per
  session and player, read by app/s/[id]/page.tsx for the first paint and by
  Schedule.tsx after it). Finished sessions ignore it. PORT §7.
- v2.5, continued (same day): courts are picked from lists on Create and Edit
  (components/CourtsField.tsx; the rules the server shares are in
  sessions/courts.ts, one `courtNames` field per court). The lists have 1–10;
  a higher number or a name is typed after "Other…". PORT §7.
- v2.6 (2026-12-28): format `versus`, "Team vs team", for special events. Two
  named teams, partners rotate inside each, scored by team (wins, then points).
  Migration 0022, additive: the enum value, sessions.team_names, signups.side.
  Draw in matchmaking/versus.ts (eight a side on four courts is a stored table),
  names, teams and score in sessions/versus.ts, app/s/[id]/VersusScore.tsx,
  play/TeamPicker.tsx, components/TeamNamesField.tsx. In its matches a1 and a2
  are always team 1. Every format there is to pick is in OFFERED_FORMATS in
  sessions/copy.ts, and formatsFor next to it says which of them somebody may: the
  team events are for super admins. Both forms and both actions use it. PORT §4.10.
- v2.6, continued (same day): format `versus_pairs`, "Team vs team (pairs)": the
  same event with fixed pairs, in Group A and optionally Group B. Migration 0023,
  additive: the enum value, sessions.group_pairs, signups.group_no and seat_no
  with a unique index, matches.pair_game. The timetable (matchmaking/
  pair-games.ts) follows from the size and the courts alone and must not change
  from one release to the next. Never draw or edit these games by hand:
  sessions/pair-draw.ts syncPairGames makes them follow the pairs, and every
  action that changes a pair or clears a score calls it. Rules shared by server
  and screens: sessions/lineup.ts. Screens: play/PairSetup.tsx, play/PairDraw.tsx,
  PairLineup, PairTimetable and PairStandings in app/s/[id]/. PORT §4.11.
- v2.6: anything a chat app reads (sessions/share.ts) is formatted in the club's
  time zone. The server runs on UTC, and only pages correct themselves in the
  browser (components/LocalDateTime.tsx).
- React resets a `<form action={fn}>` when the action finishes, also when it only
  refused, so uncontrolled boxes go blank. Create and Edit send themselves from
  onSubmit instead (sessions/send-form.ts). A form whose values React holds also
  needs `autoComplete="off"`: a browser coming Back refills the screen without
  telling React, which then sends something else. Put it on the `<form>`; in
  Safari a `<select>` ignores its own.
- Sign-up and sign-in must keep their `action`: tapped before the page's script
  has loaded, a form without one is sent with the PIN in the address. Their
  actions send back `typed` (auth/types.ts), never a PIN, and each box takes it as
  its defaultValue. A `<select>` also needs a `key` for that: React ignores a
  changed defaultValue on one already on screen.
- A "no" meant for the user is `throw new Refusal(t(...))` (lib/refusal.ts),
  never a plain Error, and is shown through useServerAction. In production
  React hides the message of anything a server action throws and only `digest`
  gets through, so that is where Refusal carries its sentence. The development
  server shows every message: check refusals on a production build
  (`next build`, then `next start`).
- GitHub runs typecheck, lint, unit tests and the build on every pull request
  and push to main (.github/workflows/checks.yml, no secrets). The dev-database
  tests are local only: RUN_DEV_INTEGRATION=1. Run auth.integration.test.ts by
  itself: it counts the accounts created that day, and the other three create
  test players in the same database. Those three can run side by side, and
  mlp/workflow (four minutes) in parts with `-t`; keep "backs up" in the same
  part as "76-game", whose session it checks.
- Session lifecycle and score writes: src/lib/sessions/. UI: src/app/s/[id]/.
  Matchups has an optional hide-scored filter, combined with player selection.
- Planners: src/lib/matchmaking/; whole-session plans versus incremental rounds.
- Rating engine: src/lib/rating/engine.ts; tuning epochs: constants.ts;
  database replay/cache publication: service.ts.
- Truth: matches + rating_seeds. rating_events and player_stats are rebuilt
  caches. Preserve old epochs and playedAt; no new rating tuning is requested.
- Authorization: auth/policy.ts (pure), permissions.ts and sessions/guards.ts.
  Every action must enforce its own resource ownership and state checks.
- Roles: player, admin, superadmin. Multiple superadmins are supported. Organizers manage their own sessions;
  superadmin can manage any. Closed-session scoring is organizer/superadmin only.
- Three dictionaries in src/lib/i18n/dictionaries/: English, zh-Hans, zh-Hant.
  Add every key in all three, preserving placeholders.
- Player record includes casual games; rating caches include rated games only.
- Backups: src/app/api/cron/backup/route.ts; weekly Vercel cron. Exclude PIN
  hashes, tokens and invite secrets. Recovery must include all session structure.
- PORT.md is the behavior handoff to a separate iOS app, with independent users,
  data and ratings. Do not require that app to copy our historical epochs.

## Working and release checks

1. Read this file, WORKLOG and git status; read bundled Next docs for APIs touched.
2. Work on a codex/* or other explicitly coordinated branch. Leave personal input
   directories untracked. Do not run another agent's task in the same checkout.
3. Test pure rules, then important server-action/DB workflows on development.
4. Run npm.cmd test, npm.cmd run typecheck, npm.cmd run lint, npm.cmd run build.
5. Update release notes in all languages, PORT and WORKLOG. Scan staged changes
   for credentials, database URLs and private inputs.
6. Preserve a rollback ref and sanitized data snapshot before a production
   migration. Never include credentials in the snapshot or commit it.
7. Push tested changes, verify the Vercel deployment and public notes. Record
   commit, migration, checks, and any remaining limitations in WORKLOG.

## Intentional behavior

Score entry accepts either rally or traditional scoring (integer 0–99, no tied
individual games). Margin versus expectation drives personal ratings, so a close
loss can gain rating. Reliability declarations remain as previously approved;
changing their policy is not part of v1.7. Automatic closure is 48h after startsAt,
or after createdAt if that is later.
Player capacity normally follows courts (6 per court), maximum 4 courts. Team vs
team with fixed pairs follows its pairs instead, on up to 6 courts.
Mini MLP permits 4–6 courts, still capped at 4/5/6 four-player teams; Swiss
permits 4–6 courts for 12–24 players (6–12 pairs).
