# Shared work log

## v2.6, continued: team events are for super admins to set up - Claude, 2026-12-29

Owner request: only super admins should see the two team vs team formats, because an
event like that takes its own setting up. And the January 17 event can be public.

- `formatsFor` in sessions/copy.ts says which formats somebody may pick. Create and
  Edit offer those, and both actions refuse any other. A session keeps the format it
  has, whoever edits it.
- A finished team event has Copy buttons for super admins only. An admin who opens
  the copy address anyway gets a blank form.
- Everything else about these events is as it was. While one is live any admin can
  still enter scores.
- The line-up of an event with fixed pairs wraps a long name instead of cutting it
  off. About 13 characters fit beside the rating on a phone, and 20 are allowed.
- The v2.6 release note says who sets these events up, in three languages. PORT 4,
  4.10 and 6; PORT-v2.6; PROJECT.
- The January 17 event is public on the live site since 2026-12-29, set by a script
  after a backup; compared with it, one column of one row changed. Anybody signed in
  can now tap "I'm in" there, which only puts them on the list without a pair.
- Checks: typecheck, lint and build; 872 unit tests; all 55 dev-database tests, and
  the new one fails without any one of the three server checks. In a browser at phone
  width on the development database, with forty made-up players: both forms, the Copy
  buttons, the line-up, the planned games, the game cards and the standings, as a
  super admin, an admin and a visitor. Not tried on an iPhone.
- No migration. Goes to production with the commit that adds this entry.

## v2.6, continued: Team vs team with fixed pairs - Claude, 2026-12-28

Owner request: the January 17 event. Two teams of 20, each with four fixed pairs in
Group A and six in Group B; every pair plays each pair in the other team's same
group; five courts, three hours; names still open.

- New format `versus_pairs`, "Team vs team (pairs)". Migration 0023, additive: the
  enum value, sessions.group_pairs, signups.group_no and seat_no with a unique
  index, matches.pair_game. PORT §4.11 has the rules.
- 52 games in eleven rounds. The timetable is known before there are any names and
  never moves: a late pair finds its games in their places, a substitute takes over
  what is left, and nobody else's game changes. It is a stored table for this size
  and a search for every other one, 1-8 pairs a group on 1-6 courts.
- A score card kept the score it had opened with. When a result came in from another
  phone, an organizer's card went on saying 0-0 and its button said "Clear score".
  That was on the live site in every format. The boxes now follow a new score, and a
  half-typed one still survives a refresh. The audit log has six cleared scores in
  all, every one in a test session.
- Each round of a draw is now timed a millisecond after the one before, in every
  format. Ratings replay by time alone, and the order inside one draw was up to the
  database.
- New for every format: "Test copy" on a session that hasn't ended, not rated and
  apart from the real one, because people were testing on the real event; "private"
  can be changed under Edit until the start; the play console says which session it
  is and, before Start, that it is casual or private; your own face comes first over
  the match list; photos are sent once a page instead of once a game.
- Three independent reviews, with their own scripts on the development database: the
  rules and data, the screens on a phone, and 101 simulated event days with 5,891
  actions. Fixed before release, each with a test that fails without the fix: the
  games of somebody who signed up after the draw were timed before their first
  rating, which would have undone what they won or lost in a rated event; a score
  cleared after the end could take the game away for good; a voided result didn't
  keep a player on their team; a copy could put a seated player on the waitlist.
  Also from the reviews: fifteen things on the screens; the play console now has the
  match list that can hide scored games; on four courts one pair's first game was in
  round 7, now nobody starts after round 3; and courts dealt so that a pair playing
  twice running seldom changes court.
- For the day: eleven rounds in three hours leave 16 minutes each, and the group's
  quickest nights took 17. If each court goes on by itself instead of waiting for
  the round, 13-minute games take 170 minutes instead of 202. The screens say so
  now. A sixth court would make it nine rounds.
- Known and left: a finished game without a score still follows the pair, so scores
  come before substitutes, which the screen says; a visitor who isn't signed in gets
  a plain 404 for a private session's link.
- **Don't roll back while such an event exists.** The older version would offer to
  draw it as a regular night and mix the teams. Delete the event first. And don't
  ship a change to matchmaking/pair-games.ts while one is drawn.
- Release note in three languages. PORT 2, 4, 4.11, 5, 7 and 16; PORT-v2.6; PROJECT.
- Checks: typecheck, lint and build; 868 unit tests; all 54 dev-database tests. In a
  browser at phone width on the development database, forty made-up players: an
  event with every name open, a test copy, start, 52 games drawn, scores from the
  play console with scored games hidden, a substitute after five rounds, an open
  pair to the end and the event ended; English, both Chinese versions, light and
  dark, 320 px wide, long team names; the refusals on a production build. Not tried
  on an iPhone.
- Released to production 2026-12-28 as 2aaccc0, after a backup and migration 0023;
  the tag backup/v2.6-pairs-before is the version before it. After it: every
  existing row is unchanged and the new columns are empty, and GitHub's own run
  passed.
- The January 17 event is on the live site since 2026-12-28, at the owner's request,
  with the owner as organizer and every spot open. It was made private and not rated,
  with 6 pm as a placeholder; the owner's decisions the same evening are below, and
  all of it can be changed under Edit until the start. A script wrote it in one transaction, with the columns
  createSessionAction stores, after a backup; compared with that backup, one session
  is new and nothing else changed. Looked at on the live site, signed in, without
  tapping anything: the session, its timetable and the setup screen.
- The January 6 session was only looked at. It was drawn and has five test scores;
  the owner will delete it and have it made again, maybe on three courts. Change
  nothing there before the owner says so. On three courts the format gives eight
  rounds, six games each, 24 in all.
- The owner's decisions for it, the same evening: it starts at 2 pm, it counts toward
  ratings, and total points decide when the teams tie on wins (what the format does
  already). Start and rating switch set on production by a script, in one transaction
  after a backup. It is still private, so its players see it once they are added; a
  test copy of it starts out unrated.
- All eleven test sessions from the entry below are gone: nine deleted by the
  organizer who made them, the last two (closed, private, no results) by the script
  above, at the owner's request, with the record the app's own Delete leaves. Compared
  with the backup, nothing else changed, and no rating did.
- The button that draws the games says "Create 1 game" when there is one (d1236dd).
- Open, for the owner: all 40 names (the second team still has to sign up for
  accounts), and which courts if they are not 1 to 5.

## v2.6: Team vs team, for special events - Claude, 2026-12-28

Owner request: a format for tournaments between two groups, scored and ranked by
team, with partners rotating inside each team. The first event has eight a side,
four courts and seven rounds.

- New format `versus`. Migration 0022, additive: the enum value,
  sessions.team_names, signups.side. PORT §4.10 has the rules.
- The draw for that first event is a stored table, because a search doesn't find
  one: every teammate once, all eight opponents, nobody a third time. Every other
  size is searched for, and the screen promises "everyone partners each teammate
  once and plays everyone on the other team" only for sizes where a test shows it.
- Teams are picked on Create, and for late arrivals on the play screen. Nothing
  is drawn while somebody here has no team. Once a player has games they stay on
  their team, because the results count for it.
- The score by team is on top of Standings: wins, then total points, then a tie.
  The owner confirmed the tie rule on 2026-12-28.
- Not done, on purpose: players choosing their own team when they sign up,
  fixed pairs in a team event, renaming a team after the start.
- Found while testing: a shared link gave the server's time, UTC. Every link was
  five or six hours late and evenings were often on the wrong day. It now gives
  the time where the club plays (sessions/share.ts), and its picture no longer
  breaks a line inside a score.
- Names in Standings were cut to four letters on a small phone when the rating
  column showed; the columns are tighter now, in every format.
- An independent review of the code found three more things, all fixed before
  release. A hand-built round counted its courts once, when the page opened, so a
  court that a late arrival made possible had no slots and the round was refused;
  that is older than this format and could happen on any night. A refusal sent
  the organizer back to setup when the other team's button was all it took. And a
  team changed on another phone during a draw would have left somebody with games
  for the team they had just left.
- Known and left: rounds added one at a time don't look ahead, so draw all seven
  at once; "Red wins!" shows once every drawn game is scored, even if another
  round is still to come.
- If this is ever rolled back: the older code shows "format.versus" as text, and
  must not draw rounds in a team session, because it would mix the teams.
- Release notes in three languages. PORT 2, 4, 4.10, 7, 13 and the v1.5 part of
  16; PORT-v2.6; PROJECT.
- Checks: typecheck, lint and build; 830 unit tests; all 44 dev-database tests;
  taking out the check for changed teams fails its test. In a browser at phone
  width, on a production build and the development database, in English and
  Simplified Chinese: create with names and teams, the refusals, somebody without
  a team, the draw for eight a side and for nine against seven, the score by team
  from the first game to the last, a substitute after three rounds, rounds by
  hand with the teams changing while the builder is open, copy with players,
  edit, and the shared link's text and picture. Not looked at: a visitor's match
  list, the Traditional Chinese screens, an iPhone.
- Released to production 2026-12-28 as 71beaf5, after a backup and migration
  0022; the tag backup/v2.6-before is the version before it. After it: every
  existing row is unchanged and the new columns are empty, pages answer, GitHub's
  own run passed, and the links of the last four sessions give their real times.
- The January 6 event is on the live site since 2026-12-28, at the owner's
  request: 16 players already on their teams, HUI as organizer. It counts toward
  ratings, which is the owner's choice; HUI or Jason can turn that off under Edit
  until the session starts. A script wrote it in one transaction, with the
  columns createSessionAction stores, after a backup. Compared with that backup,
  one session and its 16 sign-ups are new and nothing else changed. Looked at on
  the live site, signed in, without tapping anything: the session page, Edit, and
  the setup screen with both teams.
- Open: eleven of HUI's test sessions are still on the live site, nine of them
  marked Playing and one on the evening of the event. The owner was asked whether
  to delete them.
- Next: the January 17 event. The owner says 20 a side with a different setup, to
  be described later. This format takes at most 24 players on four courts, so
  that one needs a design first, not just a new session.

## Sign-up and sign-in keep what was typed, courts 1-10, still v2.5 - Claude, 2026-12-27

Owner request: fix the sign-up and sign-in forms, and let the court lists be 1 to
10 plus a typed one.

- Both forms went blank after any refusal, for the same reason as Create: React
  resets a `<form action>` when its action ends. A taken name cost a new player
  the whole form, and a wrong PIN also cleared the username.
- Now the two actions send back what was typed (`typed` in auth/types.ts) and each
  box starts from it, as the Next.js forms guide advises. A PIN is never sent
  back; its boxes go blank. The skill list also needed a `key`, because React
  ignores a changed defaultValue on a list that is already on screen.
- Not done the way Create does it, from onSubmit without an `action`: tapped
  before the page's script has loaded, the browser sends the form by itself, and
  the PIN would be in the address. A test keeps the `action` on both forms.
- The court lists end at 10, then "Other…", whose box asks for a name or a number.
  Of the 56 sessions so far 55 used nothing higher; the one on 12 and 13 still
  opens and saves. Added courts always come from the list, so a third one next to
  12 and 13 is 1.
- No migration, no production data touched, no new release note. PORT 7,
  PORT-v2.5, PROJECT.
- Checks: typecheck, lint and build; 771 unit tests; all 41 dev-database tests;
  undoing each fix in turn fails a test. In a browser at phone width on a
  production build and the development database: sign-in refused twice, then let
  in without retyping the name; sign-up refused for a taken name with a DUPR and
  with a level, then for two different PINs, then let through; both forms sent
  before any script had run; English and Simplified Chinese; courts created and
  edited with 12, a name and 10, and a list typed into one box. Not tried on an
  iPhone.
- Released to production 2026-12-27 as 50f04b2; the tag backup/v2.5-forms-before
  is the version before it. After it: pages answer, GitHub's own run passed, every
  saved session's courts are unchanged, and both live forms, sent as a visitor
  with entries that are refused before anything is written, gave back the
  username, DUPR and reliability with the PIN boxes blank. The court list itself
  was not opened on the live site, since that needs an organizer's sign-in.

## Courts are picked from lists, still v2.5 - Claude, 2026-12-27

Owner request, from admin feedback: replace the typed courts line on Create with
dropdowns, and let the organizer type a name when a court isn't a number.

- Why it confused people: the line was split on the English comma only. "1-3", or
  "1，2，3" from a Chinese keyboard, counted as one court, and the refusal that
  followed was about the number of players.
- Now: how many courts, then one list per court with 1-20 and "Other name…",
  which opens a box. How many comes first because 52 of the first 56 sessions
  used courts 1 up to however many they had. Create, Edit and Copy share
  components/CourtsField.tsx; sessions/courts.ts has the rules the server shares.
  Each court is its own `courtNames` field.
- Mini MLP and Swiss still raise the number to four, but add to the courts
  already picked; they used to replace them with 1-4.
- A name that has a word in it ("Center court", "中央场") is shown without
  "Court" in front. A typed "Court 12" or "12号场" is stored as 12, so everyone
  reads it in their own language and it can't be used next to a 12. A list typed
  into a name box ("1-3号场", "1 to 3") is refused with a message that says so.
- Found while testing: after any refusal, Create and Edit lost the title and the
  date, ticked "Counts toward ratings" again and showed no location while still
  sending one. React resets a `<form action>` when its action ends. Both forms
  now send themselves from onSubmit (sessions/send-form.ts) and keep everything.
- Also found: the browser's Back button refilled the lists on screen without
  telling React, so the form showed 12 and 13 and would have sent 1 and 2. Both
  forms now have autocomplete off and open fresh. It is on the form because in
  WebKit's source a list follows only the form's setting, so on the lists
  themselves it would have done nothing on an iPhone.
- An independent review of the code found four more things, all fixed before
  release: the forms of a list and of "Court 1" above, the setting's place, and
  that a year typed with five digits made Create do nothing.
- No migration, no production data touched. Release note in three languages;
  PORT 7, PORT-v2.5, PROJECT.
- Checks: typecheck, lint and build; 765 unit tests; all 41 dev-database tests.
  In a browser on the development database, much of it on a production build:
  create, refuse, edit, copy and draw; every format switch; Back; three
  languages; 320, 375 and 1280 wide; light and dark. Not tried on an iPhone.
- Released to production 2026-12-27 as 6c09b63; the tag backup/v2.5-courts-before
  is the version before it. After it: pages answer, the notes show the new line
  in all three languages, GitHub's own run passed, every saved session's courts
  are unchanged and read as before. The new form itself was not opened on the
  live site, since that needs an organizer's sign-in.
- Sign-up and sign-in emptied themselves after a refusal for the same reason;
  fixed later the same day, see the entry above.

## v2.5: "Hide scored matches" stays checked - Claude, 2026-12-27

Owner request: once a player checks the box during a session, it should stay
checked for that player for the rest of that session.

- It lived in the page only, so changing tabs, opening a profile or the phone
  reloading the app cleared it.
- Now one cookie per session and player (sessions/hide-scored.ts). A cookie
  because the server can read it: page.tsx sends the list already filtered, with
  no jump. After the first paint Schedule.tsx reads the browser's own copy,
  because Back shows the page as it was sent before the box was checked.
- The next session starts unchecked, and so does another player on the same
  phone. A finished session always opens with every score showing, and a list
  left open when the night ends goes back to showing them all.
- It is kept on the device, so a second device has its own. The player filter
  above it is still cleared on leaving the page, as before.
- No migration, no production data touched. Release note in three languages;
  PORT 7 and the v1.8 amendment, PORT-v2.5, PROJECT.
- Checks: typecheck, lint and build; 679 unit tests; all 41 dev-database tests.
  In a browser at phone width on the development server: tabs, a profile, Back,
  reload, saving a score, a second session, a second player and a visitor on the
  same browser, and a session ending while its list was open. Tabs, Back, reload
  and the second session again on a production build. Not tried on an iPhone.
- Released to production 2026-12-27 as cae9175; the tag backup/v2.5-before is the
  version before it. After it: pages answer, the notes show 2.5 in all three
  languages, GitHub's own run passed, and as a visitor the live server sends the
  box checked on an open session and ignores it on a finished one. No open
  session had a scored game to hide at the time.

## Two formats do what their names say, still v2.4 - Claude, 2026-12-26

Owner request: the regular round robin should only make everyone partner with
everyone else once and leave the rest to chance, with no gender consideration;
"Partner once, face twice" should let nobody face the same player more than
twice, with a simple description that doesn't mention men's or women's nights.

What the code did before, on the six real regular nights since 11-22: nobody
partnered twice, but it also spread opponents evenly and (since v2.3) kept two
men off two women. And "Partner once, face twice" drew mixed nights like the
regular one by default, and let a third meeting in at several player counts
without an exact design and on some shorter nights.

- Regular: matchmaking/regular.ts, one rule, everything else a shuffle. A new
  night, a rebuild and an added round are one call that counts the rounds
  already played, so a mid-night arrival no longer makes partners repeat, and a
  night longer than the rotation has everyone partner everyone first. It looks
  for the longest run even when fewer rounds are asked for, so a round added
  later still has new partners, and has a budget so that a crowd arriving late
  can't make it run for a minute.
- Partner once, face twice: the same on every night. The men/women choice from
  12-24 is removed (gender.ts mixedRoster, plan.ts exactOnMixed, schedule.ts
  scheduleInputs and err.exactGone went with it). A second table of base rounds
  covers the sizes without an exact design. Where the search can't keep both
  limits, the night is cut from the design, so nobody meets a third time at any
  length up to the design's, 4 to 24 players. A rebuild keeps the rounds it has,
  newcomers in the seats of whoever left. When the group has grown or shrunk it
  has to search, and a few pairs may still meet a third time (measured numbers
  in PORT 4.9). None of the 39 real nights since August had anyone join or leave
  mid-draw. On mixed nights it still picks the seating with the fewest
  two-men-against-two-women games, which costs neither limit.
- Gender balanced is unchanged, and is now the only format with a rule about
  gender.
- Play screen: the round count follows who is here until somebody types. One
  line says when the rounds asked for are more than the format can keep its
  promise for, on a new night, an added round and a rebuild (plan.ts
  roundsLeft). A rebuild starts at the number of rounds it replaces, in every
  format, instead of a whole night.
- A rebuild checks everything before it removes a round (these two formats also
  draw first and swap old for new in one locked step), so one that is refused
  leaves the night as it was. One that crosses with a score entry is refused
  rather than losing the score.
- Texts in three languages: both descriptions and the two v2.4 release notes.
- What random opponents cost, 40 draws each: with 10 players on 2 courts the
  pair that meets most goes from about 3.3 to 4.3 meetings and 5 of 45 pairs
  never meet (1 before); with five men and five women about 3 of 20 games are
  two men against two women (0 before). "Partner once, face twice" has 2, 0, 0.
- An independent reviewer read the first version, redrew it at every size and
  compared 2,005 draws of the other formats with the old code (identical). It
  found the third meetings in same-size rebuilds, the missing warnings on added
  rounds and rebuilds, the slow crowd case and a few sentences the code didn't
  back. All fixed above.
- No migration, no production data touched. Docs: PORT 4.1, 4.4, 4.6, 4.9 and the
  rebuild section of 5; PORT-v2.4; PROJECT.
- Released to production 2026-12-26 as c606862; the tag backup/v2.4-before-formats
  is the version before it. Before it: 674 unit tests and all 41 dev-database
  tests; typecheck, lint and build; the changed screens in a browser at phone
  width in English and Simplified Chinese, with a rebuild after a player left.
  After it: pages answer, the notes show the new text, and GitHub's own run
  passed.

## Review fixes, still v2.4 - Claude, 2026-12-24

The owner approved these items from the review below and asked to keep the
version at 2.4. Declined: a rating correction for uneven men/women games.

- Regular round robin ignores ratings again. schedule.ts scheduleInputs decides
  what the planner is told, per format, and has a test that can fail. On the
  seven regular nights since 11-22, redrawn 25 times each with the real rosters,
  the pair that meets most falls from 3.7 to 3.2 meetings on average; still no
  two-men-against-two-women games.
- Next.js 16.3.6 to 16.5.3, plus ws, sharp, semver and source-map-js; zod removed
  (unused). npm audit reports nothing for production packages; four moderate ones
  remain in drizzle-kit, a local tool. `next dev` 16.5 adds a second managed block
  to AGENTS.md.
- lib/safe-path.ts is the one check for paths taken from a URL or form.
- Sessions close 48 h after the later of start and creation. Rounds are numbered
  by position, so a gap in the stored index never shows; independent-audit.test
  expected the stored one and was updated.
- Sign-ups: 40 per 24 h and a superadmin switch (auth/signups.ts, settings row
  signups_open). Limit, account and starting rating share one transaction under
  advisory lock 72417003.
- Admin lists players who typed a wrong PIN and haven't got in since; attempts
  are kept 30 days for real usernames, 7 for others. policy.ts canResetPin is
  now the only copy of that rule.
- "Partner once, face twice" on a mixed night: the coed-safe draw stays the
  default and the organizer can pick the exact one, told how many games will be
  two men against two women. opponent.ts coedSeats matches an exhaustive search
  on every split up to 17 players.
- Updating a DUPR with reliability blank or 0 asks for a second tap. Rankings no
  longer says "dropped off" to players who may never have been listed. The caps
  of 200 (Admin) and 300 (Rankings) are gone.
- Refusals are readable on the live site. v2.0 claimed they were shown under the
  button; that was only true in development. In production React replaces the
  message of anything a server action throws, so organizers saw "Minified React
  error #441". lib/refusal.ts carries the sentence in the error's digest; all 95
  translated throws use it and refusal.test.ts fails on a plain Error. Mini MLP,
  Swiss and Back to setup now use the shared hook, and a refused Void or Restore,
  which showed nothing at all, does too.
- .github/workflows/checks.yml: typecheck, lint, unit tests and build on pull
  requests and pushes to main; read-only token, no secrets.
- An independent reviewer read the whole diff before release. Its six findings
  were each confirmed here and fixed: the refusals above; newcomers who tried to
  log in before signing up were listed as locked out; 0 reliability skipped the
  second tap; the exact draw could be created for a different number of players
  than the organizer was shown; two labels promised more than was true.
- No migration. Docs: PORT §3.10, 4.1, 4.9, 5, 6, 7, 10, 12; PORT-v2.4; PROJECT.
- Released to production 2026-12-24 as f238a1f. Before it: 573 unit tests and all
  38 dev-database tests; typecheck, lint and build; the same steps GitHub runs,
  on a fresh clone without keys; the changed screens in a browser at phone
  width, with the refusals, a draw, a score and a sign-in on a local production
  build. After it: pages answer, links that lead off the site are dropped.
- Production data, at the owner's request: one session's 14 unplayed games and
  their 7 rounds deleted (its organizer had replaced that draw by hand). A
  row-by-row comparison with the backup shows no other change; ratings are
  identical. Audited as session.discard_unplayed.
- Rollback: tag backup/v2.4-before-fixes restores the previous code; no schema
  change to undo.

## Review of games, accounts, ratings and repo - Claude, 2026-12-24

Owner request. Read-only: nothing in production or the code was changed.
Four analysts over a sanitized snapshot, two skeptics re-checking every
finding, then the main numbers recomputed once more. Full results are local
only because they name players: .scratch/december-review.json.

- Healthy since 11-22: 132 games by 48 players, all scored; every rated game
  has its four rating events and the engine replay matches; no regular draw
  put two men against two women; sliding sign-ins work.
- Regression from 79628c2: service.ts createAllRounds passes ratings to the
  regular format (genders are now set for it too), so it is no longer
  rating-blind as PORT/PROJECT say. The "stays rating-blind" test compares two
  identical calls and cannot fail. Scores and ratings are unaffected.
- A session dated more than 48 h back is closed by closeStaleSessions as soon
  as it is created.
- First mixed night in the opponent format: the organizer replaced the
  coed-safe draw by hand with the exact design.
- The owner chose what to build; see the entry above.

## Shorter text for "Partner once, face twice" - Claude, 2026-12-24

Player feedback via the owner: the v2.4 format's explanation is too long.
format.opponent is now just the name; form.desc.opponent, play.rounds.
opponentMixed and notes.v24.opponent are one short line each, in three
languages. The play screen still gives exact games-per-player numbers.
No version bump or new note (still v2.4). Checked on dev at 375px.

## Released: v2.4 "Partner once, face twice" (PR #1 by Alec) — Claude, 2026-12-15

First outside contribution: GitHub PR #1 from liangbosdu (Alec Liang, user
18birdies here), "Add the opponent balanced round robin format", two commits
on main c24a54f. Reviewed before anything ran: every changed line read; no
dependency, config or secret access; the 2,118-line drizzle snapshot differs
from 0020 only by the enum value; 535 tests, typecheck and lint passed in an
isolated checkout without the env file. Independent checks: 200 seeded draws
for each of the 25 (players, courts) cases where the design fits 20 rounds
were all exact; the fallback always produced valid nights in 0.7–2.2 s at 20
rounds. Found: on coed rosters the design forces MM-v-FF games (minimum 2 of
14 with 4+4, 4 of 33 with 6+6, 6 of 60 with 8+8; random draws 2–11) against 0
for the regular round robin since v2.3. Owner approved the PR and decided the
format should not apply to coed nights; release as v2.4 with a thank-you to
Alec (18birdies).

- Merged Alec's commits unchanged (fast-forward), then on top:
  gender.ts mixedRoster (2+ stated men and 2+ stated women); service.ts runs
  the opponent planner only when the roster is not mixed, otherwise it falls
  through to the regular round robin (gender rule, partner once);
  PlayControls/page pass `mixed` so the play screen suggests the regular
  length and shows play.rounds.opponentMixed; display name "Partner once,
  face twice" (enum stays `opponent`) so it isn't confused with the
  rating-balanced round robin; form.desc.opponent says it's for men's or
  women's nights; release notes v2.4 (notes.v24.opponent, notes.v24.thanks)
  in three languages.
- Tests: mixedRoster unit tests; dev-DB test draws an 8-man night (exact: 28
  pairs partner once, face twice) and a 4+4 night (0 MM-v-FF, 28
  partnerships once). Migration 0021 applied to pickleplay_dev.
- Docs: PORT §4 list and §4.9 (coed rule, contributor), PORT-v2.4.md,
  PROJECT.md.
- Checks: typecheck, lint, 569 tests incl. all dev DB workflows, build.
  Browser (dev): a 5-woman night suggests "4 games each, sitting out 1 —
  everyone partners each other once and faces each other twice" and stored 5
  rounds, all 10 pairs once/twice; a 4+4 night suggests 7 rounds with the
  mixed-night note; session page and create form show the new name and
  description at 375px; /notes shows v2.4 with the thanks. Fixtures deleted.
- Released 2026-12-15 in the safe order: sanitized backup
  local-backups/v2.4-backup-1797364451100.json (140 players, 39 sessions, 745
  matches, 2,964 rating events); db:migrate:prod applied 0021 (22
  migrations, 'opponent' in session_format); verify snapshot
  local-backups/v2.4-verify-1797364464411.json shows all twelve tables
  unchanged; then main fast-forwarded to 8fcb28d and pushed. /notes served
  "Version 2.4" with the thank-you 60 s later; home, /login, /leaderboard,
  /register 200. GitHub marks PR #1 merged (2026-12-15T19:54Z). Script:
  .scratch/v24-release.mjs.

## Opponent balanced round robin (unreleased) — Claude, 2026-12-14

Request (Alec): a new format, "Opponent balanced round robin": every pair
partners once and opposes twice whenever the player count allows it (e.g. 4,
8, 9); otherwise balance how often each pair faces each other. Branch
claude/opponent-balanced-rr, local only, not pushed or released.

- Math: the design is a whist tournament, possible exactly for n ≡ 0 or 1
  (mod 4). Alec agreed to stay within the 20-round cap, so the exact design is
  used when it fits: 4–5 on any courts, 8–9 on 1+ courts, 12–13 on 2+, 16 on
  3+, 17 on 4. Beyond that the fallback balances.
- Base rounds for 4–24 players found by exhaustive search (cyclic, plus
  Z_3 × Z_3 for nine) and embedded in matchmaking/opponent.ts.
- Fallback: annealing with priorities games > partners > opponents > back-to-
  back rests. Measured: 11 players / 2 courts / 11 rounds gives no repeat
  partner and every pair faces 1–2 times; 10/2/10 and 14/3/14 opponents
  within 1–3. Takes ~0.2–1.3 s per draw, once per session.
- Files: matchmaking/opponent.ts (+ test), plan.ts planOpponentRounds,
  service.ts (createAllRounds branch; extra rounds use the regular
  generator), schema enum + drizzle/0021_oval_genesis.sql, format lists in
  sessions/actions.ts, edit-actions.ts, copy.ts, SessionForm, EditForm,
  PlayControls hint, strings in three languages, PORT §4.9, PROJECT.
- Assumptions (Alec away, to review): rating- and gender-blind like the
  regular round robin; listed second in the picker; no release note or
  version bump yet; enum value `opponent`.
- Checks: 535 tests pass (48 new), typecheck, lint, build. 2026-12-15:
  migrations 0000–0021 applied to a fresh pickleplay_dev (Alec's own Neon
  project, not the shared one); browser pass as dev_ana: the format shows in
  the picker and on the session page, the round box suggests 7 for 8 players
  on 2 courts, and Create all matches stored 7 rounds / 14 matches where all
  28 pairs partnered once and faced each other twice. The hint drops
  "sitting out 0" when nobody rests (play.rounds.whistNoBye).

## MIT license — Claude, 2026-12-08

Owner request: the repo is already public; license it so people can reuse it.
Added LICENSE (standard MIT text, copyright 2026 Hui Yu, the git author),
"license": "MIT" in package.json (still "private": true, which only stops
npm publishing), and a License section in README.md. Checked first that none
of the private folders (pressure test, dupr forecast, mini MLP input, special
event, from wechat program, local-backups, .scratch) are tracked: 0 files.

## Open sign-up and the Xupr name — Claude, 2026-11-28

Owner requests: drop the invite code for new players; rename the app from
PicklePlay to Xupr. No version bump or release note (stays 2.3, in line with
the owner's earlier preference); no migration. Branch claude/open-signup.

- Open sign-up: registerAction no longer checks a code (the first account
  still becomes superadmin); RegisterForm and register page drop the code
  field and its count query; shared session links drop &code=; admin
  InviteCard, rotateInviteCodeAction, canManageInviteCode/canRotateInviteCode
  and src/lib/invite.ts removed; 17 unused strings removed and me.adminHint /
  admin.roleNote reworded in three languages. The settings row invite_code is
  left unused. Old links with ?code= still work (ignored). Consequence told to
  the owner: anyone with the link can register, and the code was also the
  only way to close sign-ups.
- Name: app.name and common.rating ("Xupr Rating") in three languages, the
  two release notes that named the app, manifest name/short_name, share-card
  alt text, "xupr" reserved as a username. Internal names unchanged
  (package, repo, databases, pp_* cookies, pickle-play-web.vercel.app).
  Icons are a plain ball graphic, no text. Home-screen installs keep the old
  label until re-added.
- Checks: typecheck, lint, 519 tests incl. dev DB workflows, build. Browser
  (dev): sign-up form has no code field; a throwaway account registered and
  signed in straight away (then deleted, no orphans); Me, home and tab titles
  read Xupr; manifest name Xupr.
- Released as bca2a33 (main), live 45 s after the push: production /register
  is titled "Create account · Xupr" with no code field, manifest name Xupr;
  home, /login, /notes, /leaderboard 200.

## v2.3 follow-up: sign-in, PINs, Rankings, cleanup — Claude, 2026-11-22

Owner's decisions on the review recommendations: (1) sliding sign-in yes;
(2) "reset Bryant and zhuqiang to their original PINs" — not possible, PINs
are one-way hashes and nobody can read them; their original PINs are still
in place and they are not locked out, so nothing was changed (see below);
(3) Change PIN, "Username" label, forgotten-PIN hint yes; (4) group-wide cap
yes; (5) list by earned reliability yes; (6) delete the three test sessions
yes; (7) hold at 50%, view-time listing, "3–4 sessions" copy yes;
(8) co-organizers no. Version stays 2.3: the coed change released as 2.4
earlier today was folded into 2.3 (2.4 entry removed, notes.v24.coed renamed
notes.v23.coed, PORT-v2.4.md merged into PORT-v2.3.md).
Branch claude/v2.3-followup (local rename of claude/v2.4).

- Sign-in: auth/session.ts renews the token to a fresh 90 days on any visit
  more than a day after the last renewal (renewSession via SessionRenewer in
  the root layout, since Server Components can't set cookies); only a valid
  token of an active player. A signed pp_device cookie (~400 days) marks
  browsers that have signed in as a player.
- PINs: auth/actions.ts changePinAction (current PIN + new twice; wrong
  current PIN counts against the per-name limit; other devices signed out;
  audit player.change_pin); ChangePinCard on Me; login label "Username" and
  "use your username" wording; forgotten-PIN hint only after a wrong PIN.
- Sign-in budget (auth/rate-limit.ts reserveLoginAttempt): each attempt is
  reserved as a failure under advisory lock 72417002 before the scrypt check;
  per name 5/15 min; group budget 30/15 min or 60/day over real usernames
  only; known devices exempt; Change PIN skips the group budget; one
  auth.busy audit row per window. Dev test: 10 simultaneous reservations at
  26/30 let exactly 4 through.
- Rankings: engine outputs evidence totals at the timeline end and a
  rank_hold flag (enter 60 / hold 50) without touching any rating;
  rating/listing.ts evaluates earned reliability at view time; leaderboard
  uses it, falls back to v2.1 while evidence_at is null; card shows earned %
  (floored) with a "dropped off after a break" variant for players with 24+
  games. Migration 0020_groovy_loki adds the five player_stats columns.
  Production replay (read-only): 2,548 events and 132 ratings bit-identical;
  listing today 30 → 27 (out: Shannen, Alex, King, Chinda, Claire, Ben; back
  under the hold: 18birdies, Eunice, Jennifer).
- Copy (three languages): reliability help text, "?" text and settling
  footnote now say about 3–4 rated sessions; admin reset note mentions Change
  PIN; release notes 2.3 gain coed, sign-in, PIN and Rankings lines.
- Pre-release review workflow (4 reviewers + 4 skeptics): renewal and Change
  PIN clean; fixed the confirmed findings — group cap DoS (real names only +
  known-device exemption), check-then-act race (reservation), hint during the
  pause, card fallback, RANKINGS placement, PORT §2 columns, PORT-v2.3 intro.
  Release order taken from it: backup → migrate → push → Ready → backfill →
  delete tests → verify. Full results: .scratch/v23b-review.json.
- Signed out already (need their PIN, renewal can't help): Bryant (admin),
  Chinda, Daniel (admin), Hao (admin), Heyang, Liang, Zeng, ikun, zhuqiang.
- Checks: typecheck, lint, 520 tests incl. all dev DB workflows, build.
  Browser (dev): Rankings card 20% earned for dev_ana and dev_kit (typed 100%,
  0 games) no longer listed; Change PIN refuses a wrong current PIN; login
  shows "Username" and the hint; a 10-day sign-in renewed to 90 on one visit.
- Released 2026-11-22 as 6245740 (main), in the reviewed order:
  1. backup local-backups/v2.3b-backup-1795376926673.json (132 players, 37
     sessions, 819 matches, 2,548 rating events; no PIN/token hashes);
  2. db:migrate:prod applied 0020 (21 migrations; five columns present);
  3. push; new login page live 45 s later;
  4. Rankings backfill (.scratch/v23b-backfill.test.ts, advisory lock
     72417001, dry run then apply): replay maxDiff 0, 132 rows updated, only
     the five new columns, rank_hold true for 28;
  5. deleted the three never-scored test sessions with session.delete audit
     rows attributed to Jason (160 scheduled matches, 42 rounds, 40 ties, 17
     teams, 68 signups cascaded); no recompute needed (no completed games);
  6. verify local-backups/v2.3b-verify-1795377029479.json: all twelve tables
     unchanged apart from the deleted test sessions and the new columns;
     evidence filled 132/132.
  Live: /notes tops at 2.3 with the new lines and no 2.4; Rankings 27 (18
  Boy, 9 Girl), Shannen/Alex/King gone, 18birdies/Eunice/Jennifer listed.
- Bryant and zhuqiang: no change made. Their original PINs still work and
  neither is locked out; if they can't remember them, an admin sets a
  temporary PIN and they can now change it back to their own under Me.

## Released: v2.4 coed rule for the regular round robin — Claude, 2026-11-22

Owner approved the review recommendation: apply the no-men-vs-women rule to
coed nights run as the regular round robin. Other review items are awaiting
the owner's choice per item (recommendations being drafted); fixed-partner
idle pairs and score-correction audit were declined; smaller items passed.

- Evidence (review): men-v-women games in 10 of 11 mixed regular sessions;
  men won 28 of 32 on a 0.176 mean rating edge.
- matchmaking/service.ts: genders go to the whole-session planner for both
  round robins (ratings still only for gender-balanced). Regular keeps the
  plan even if a violation remains (only the forced case: exactly two women
  in a full rotation), so partner-once holds; gender-balanced still discards
  such a plan. generator.ts: WEIGHTS.regular.gender 1000 (hard rule when
  adding rounds or rebuilding) and the MM-v-FF pre-swap for regular.
- Measured before shipping (temporary opt-in simulation, deleted): 8–16
  players, 2–8 women, 12 seeds each. Whole-session violations 1–8.5 per night
  → 0 (1 in the forced case, as before); partner repeats 0 → 0; most-repeated
  opponent +0.1–1.2 meetings; pairs never meeting +0–2; time unchanged.
  3,000 restarts recovered little at 6x time, so 500 stays. Round-by-round:
  violations → 0, a few extra partner repeats on 2–3 women rosters.
- Tests: gender.test.ts updated (regular weight) plus four regular-format
  tests; setup.integration dev-DB test draws a 4M/4F regular night (7 rounds
  + 1 added): zero MM-v-FF, all 28 partnerships once. Note: sessions.format
  defaults to 'balanced', so the test sets format 'regular' explicitly; the
  balanced format still allows MM v FF (unused since August; not in scope).
- Strings: form.desc.regular and form.desc.gender reworded (gender-balanced
  is now distinguished by rating balance and by giving up a partnership
  rather than allowing the forced game); notes.v24.coed; release note v2.4.
  PORT §4.1 and §4.4, PORT-v2.4.md, PROJECT.md.
- Browser (dev): create form shows both new descriptions; /notes shows v2.4.
- Checks: typecheck, lint, 509 tests incl. all dev DB workflows, build.

## Released: v2.3 names instead of "You" — Claude, 2026-11-22

Owner request with a player's screenshot (zh-Hans, Sunday women's RR, one
court): the score card read "你（Jennifer） & R…", so the "You (name)" prefix
pushed the partner's name off the row. Asked to drop the "you" wording and just
highlight the viewer's name, as release v2.3. Branch claude/v2.3 from main.

- app/s/[id]/MatchCard.tsx: Side lists one player per line with a 20px avatar;
  the viewer's username is bold accent, own partner semibold, opponents muted;
  each name truncates alone. Two lines match the 44px steppers, so the card
  does not grow. Voided rows use a Names helper with the same highlight. The
  score box's accessible name stays "A & B".
- app/s/[id]/Schedule.tsx: read-only rows and the player filter chip show the
  username (chip bold for the viewer) instead of "You (name)" / "You".
- app/s/[id]/Standings.tsx: the "me" badge is gone; the row tint stays and
  the name is bold accent.
- Strings common.youNamed, schedule.filterYou, common.me removed (three
  languages); notes.v23.names added; release notes v2.3 (2.2 has no note, so
  /notes goes 2.1 → 2.3). PORT.md layout note, PORT-v2.3.md, PROJECT.md.
- Browser (dev, 375px, temporary players dev_JenniferWong and dev_RenaeChenX,
  one-court live session): cards show both full names with dev_ana in orange;
  scored, voided, restored; Standings row orange with no badge; after ending
  the session, dev_ben (zh-Hant) sees read-only rows with dev_ben in orange and
  the filter chip in bold; no horizontal overflow; no console errors. Fixture
  session and both players deleted; no orphans.
- Checks: typecheck, lint, 477 unit tests, build.
- Data review: sanitized read-only snapshot
  local-backups/v2.3-review-snapshot-2026-11-22T17-27-09-081Z.json (no PIN or
  token hashes, no settings; script .scratch/v23-snapshot.mjs); five analysts
  plus independent verifiers ran over it, reading only that file.
- Released as 4643e0a; /notes served "Version 2.3" 45 s after the push. Home,
  /login, /notes, /leaderboard 200.
- Review result (37 findings: 17 confirmed, 20 adjusted, 0 refuted, plus 14
  items the verifiers added; full JSON in .scratch/v23-data-review.json).
  Reported to the owner; nothing below has been acted on:
  - Sign-in: tokens last a fixed 90 days and never slide; all 4 PIN resets
    since 10-22 landed on day 90–105 of the account. 17 of 67 recent players
    are signed out by 12-13. Bryant (admin) and zhuqiang have failed attempts
    and no sign-in since. Players cannot change their own PIN; the login field
    says "Your name", so people type real names; a forgotten PIN has no hint
    and has produced duplicate accounts. Only a per-username throttle exists.
  - Rankings: 6 of 30 listed are there only by a typed DUPR floor — Alex (#3)
    and King (#23) with 0 games, Shannen (#1) from a back-logged 4-person
    "Practice". Regulars flicker on and off around 60% because the game-count
    term decays; membership changes only when the cache is rebuilt. The
    reliability copy credits mixed partners, but game count decides it
    (about 27 games over 3–4 sessions).
  - Data: three closed Mini MLP test sessions (160 scheduled matches) are in
    production History and block deleting 32 players; "Sunday Round Robin" is
    dated 08-15 but was played 08-09. Score corrections are not audited.
    played_at is the draw time, not play time.
  - Fairness: fixed-partner medal nights left 20 of 52 players idle for both
    medal rounds with a court free; 5 of 6 fixed nights had a winless pair.
    Coed nights run as regular allow men-vs-women games (men won 28 of 32 with
    a 0.176 mean rating edge). 25 of 85 player-sessions were outside the band
    in the session title. Only HUI can run nights (created 33 of 37).

## Released: admin PIN reset fix (no version bump) — Claude, 2026-11-07

Owner report: ProfWu forgot his PIN; HUI reset it in Admin and the player
still could not sign in. Read-only audit of production: account active,
scrypt hash present, no `player.reset_pin` audit row (the reset never
happened), 11 failed attempts today with 5 inside the last 15 minutes (rate
limit in force), and his only sign-in token had expired that morning — the
90-day session ending is why he suddenly needed the PIN.

Cause, the same as BoRong on 2026-10-02: the admin form ran the player
guessability rule, so the requested all-same-digit PIN was refused, and the
refusal rendered at the top of the 125-row roster card where it went unseen.
Even a successful reset would have left him locked out for up to 15 minutes,
because the old failed attempts were kept.

- Recovery (owner-requested, applied 2026-11-07 ~18:05Z through the app's own
  scrypt implementation, .scratch/profwu-recover.mjs, dry-run then apply in
  one transaction): PIN set to the requested temporary value, 1 token
  revoked, 11 attempts cleared, audit row `player.reset_pin` attributed to
  Jason, stored hash verified against the PIN and against a wrong one. No
  credentials in this log; nothing else changed. Verification was hash and
  state checks, not a sign-in as the player.
- Fix: auth/pin.ts validatePinDigits (4–6 digits only) used by
  resetPinAction; the reset also deletes the player's login_attempts and
  returns `ok`; admin/RosterCard.tsx ResetPinForm gives each row its own
  state so the refusal or confirmation shows under the typed PIN. Strings
  (placeholder, note, admin.pinResetDone) in three languages; PORT
  permission table and §auth; PROJECT. Shipped first as v2.2 with a release
  note (2053917); the owner asked for no note, so the note and the 2.2 entry
  were removed and the version shown stays 2.1.
- Tests: new auth/pin.test.ts (hash/verify, full-width digits, malformed
  hashes, both rule sets).
- Browser (dev): reproduced ProfWu's state on dev_jo — five wrong PINs on
  /login, sixth refused with "Too many attempts. Try again in 13 minutes."
  As dev_ana, Admin → dev_jo → Reset PIN 1111 → "PIN set. dev_jo can sign in
  with it now." shown in green under that row; login_attempts for dev_jo 0,
  one audit row. Logged out, signed in on /login as dev_jo with the new PIN
  at once: redirected home, Me shows dev_jo. No console errors. (dev_jo's
  dev PIN is now the temporary one.)
- Checks: typecheck, lint, 478 unit tests, build.
- Released as 2053917, fast-forwarded to main and pushed 2026-11-07; /notes
  served "Version 2.2" 45 s later. No migration. Home, /login, /notes 200.
  Post-release read-only check of ProfWu: active, 0 login attempts, 0 tokens,
  one `player.reset_pin` audit row (Jason, 17:59Z).
- Note removed at the owner's request (e942cc6, pushed and live within a
  minute): /notes shows 2.1 as current again; the fix itself is unchanged.
- Follow-up at the owner's request: the "too easy to guess" rule is removed
  for everyone (signup too) — validatePin is 4–6 digits only; the separate
  validatePinDigits and err.pinGuessable (three languages) are gone. Lockout
  clearing on reset was already in place for any admin or superadmin reset
  (resetPinAction deletes the player's login_attempts). PORT §auth, PROJECT.
  Released as b4ea568 (typecheck, lint, 477 tests, build); Vercel's GitHub
  status for the commit is success; /login and /register 200, /notes still
  shows 2.1. Unit tests cover the rule (1111 and 1234 accepted, 123 refused).

## Released: v2.1 rankings list established ratings only — Claude, 2026-10-30

Owner's request: with the v2.0 decay in place, Rankings should show only
ratings without a `?`. Branch claude/v2.1 from main 8cd5d4f.

- app/leaderboard/page.tsx: rows are listed players with provisional=false,
  per tab; a footnote (or the empty-state hint) counts players in that tab
  still settling (rank.settling / .plural); a card tells a provisional viewer
  their reliability and the 60% bar (rank.meSettling). The `?` suffix and
  rank.questionMark are gone from this page (Me and the rating page keep it).
- Strings in three languages; release notes v2.1 (notes.v21.rankings);
  PORT.md §10; PROJECT.md.
- Browser (dev, dev_ana): with every dev player provisional, All shows the
  "not ranked yet — 47% reliable" card, "Nobody in this list yet" and "12 more
  players are still settling in"; Girl tab counts 6. After an admin
  correction gave dev_kit 100% reliability, All lists dev_kit at 🥇 with no ?
  and the footnote counts 11. No console errors. (The correction stays in the
  dev DB; it also moved dev_ana to 44%, the v2.0 fade applying at the first
  post-epoch event, as designed.)
- Checks: typecheck, lint, 473 unit tests, build.
- Released as 80c4aa4, fast-forwarded to main and pushed 2026-10-30; /notes
  served "Version 2.1" 45 s later. No migration. Production rankings now list
  34 players on All (21 Boy, 13 Girl) with 88 still settling; home 200.

## Released: v2.0 review fixes — Claude, 2026-10-22

Released as f837d3c (fast-forwarded to main, pushed 2026-10-22 evening). Order
was deploy first, then migrate: the new code never reads players.imported_*,
so dropping the columns after the build went live left no window where the
running code could fail. Rollback tag backup/v2.0-before (5294b16) pushed.
Sanitized production backup before migrating:
local-backups/v2.0-backup-1792718304361.json (125 players, 30 sessions, 695
matches, 2,124 rating events, 133 seeds; no PIN hashes/tokens/settings) — it
keeps the four imported records that the migration removed: Jason 162/96,
Gideon 236/158, JudyH 55/36, Hao 35/18. /notes served "Version 2.0" 45 s after
the push; then migration 0019 applied to production; verify snapshot
local-backups/v2.0-verify-1792718441658.json shows all twelve source/cache
tables unchanged and the three columns gone. Home, /notes, /leaderboard,
/p/Jason and the record page 200; /me 307 to login; /api/dev-login 404.
Script: .scratch/v20-release.mjs. No rating cache was touched: ratings and
reliability rings change only at each player's first scored game after the
2026-10-23 epoch. Rollback: the tag restores code; the imported_* values exist
only in the backup JSON, so a schema rollback would need a manual restore.

Branch claude/v2.0 from main 5294b16 (v1.9). Full review of the app (Codex's
work included) produced 15 findings; the owner chose: fix 1–8, 9 with an
optional reliability on self re-seed, 10(b) fading floors, 11–12 as proposed,
13 weekly cleanup, 14 no change, 15 invite validation + live-only discard, and
#6 by removing the imported-record feature entirely ("all games need to be
played here either rated or casual, no more imported record").

- Errors reach the screen: components/useServerAction.tsx (run/pending/error +
  ActionError) replaces the fire-and-forget transitions in PlayControls,
  ManualRound, MedalRoundCustom, RsvpButtons, RosterEditor, LanguageCard;
  app/error.tsx boundary. Strings err.actionFailed, error.title/body/retry.
- Edit: raising max_players promotes the waitlist under the session lock
  (helpers promote/resequence/detach moved to sessions/roster.ts, not a "use
  server" file). Create validates invite ids (err.inviteUnknown). Discard round
  only while live (err.sessionClosed). Fixed partners needs two pairs
  (err.needTwoPairs; createNextRound never stores an empty round); buttons
  disabled with play.partnersNeedTwo. Swiss shows swiss.locked after round 1.
  "Unscored" on the session page excludes voided games.
- Backup schema 3 adds swiss_byes and swiss_playoff_games; weekly cron also
  prunes expired auth tokens and login attempts older than 7 days
  (auth/housekeeping.ts; checkOnly flag kept).
- Career = every completed game here (profile/queries.ts completedMatchesOf,
  careerOf); Me, My rating, record, rankings and admin agree; only the rating
  ignores casual nights. Import form, admin clear, actions, 20 strings and the
  players.imported_* columns removed (migration 0019_volatile_loa, applied to
  pickleplay_dev; production pending the release below).
- Rating v2.0: RATING.DECLARED_FLOOR_HALF_LIFE_DAYS = 90, new dated epoch
  2026-10-23 (last match 2026-10-17); TUNING_V1_4 keeps the permanent floor for
  earlier matches. Engine State.declaredAtMs; self re-seed with a reliability
  keeps the books and floors at min(declared, 60%); blank = 0 = back to
  provisional, as before. Replay against production (read-only, opt-in script)
  reproduced all 2,124 events and 125 ratings bit-identically; a preview game
  on 2026-10-25 moves 98 rings (14 reliable -> provisional). Rings change only
  at a player's first scored game after the epoch.
- Reseed form takes an optional DUPR reliability (reseed.reliability/Hint);
  wording updated for fading floors (reseed.hint, auth.duprHint,
  admin.adjustNote, rating.reliabilityExplained). Release notes v2.0 in three
  languages. PORT.md §2, §3.6, §3.9, §3.10, §5, §7, §8, §10, §15; PORT-v2.0.md;
  PROJECT.md (recompute revisit threshold ~5,000 matches).
- Tests: rating/engine-v2.test.ts (10), setup.integration (+3 dev DB),
  Codex's independent audit double learns execute() and the players read.
- Browser (dev, dev_ana): Me shows Version 2.0 and career 26/22/85% with no
  import card; /notes lists v2.0; rating page has the reliability field and
  new wording (375px: no overflow); fixed session with 0–1 pairs shows the
  disabled Create button and hint, and a stale tab pressing Create after a
  pair was split elsewhere shows the server's refusal under the button; Edit
  raising 4→6 promoted both waiting players in order. Found and fixed a
  pre-existing dev hydration mismatch: SVG <title> in RatingChart and
  MarginChart now takes one string child. Fixtures deleted (0 orphans).
- Checks: typecheck, lint, 500 tests incl. all dev DB workflows, build.

## Released: v1.9 Swiss format — Claude, 2026-10-05

Branch claude/v1.9-swiss from main 6f22afa. Reviewed Codex's v1.8 releases
(courts 4–6, draws/notes, random mixed, hide-scored filter, ops fixes) first:
no defects found; all 447 tests incl. dev DB passed on 6f22afa. Codex's open
rating question (self-service DUPR re-seed resets reliability to 0 for an
established player, e.g. HUI) was reported to the owner and left untouched.

User decisions: Swiss is for fixed pairs, an alternative to RR + medals.
Everyone plays every round (no CS eliminations); round 1 seeded by rating or
random (organizer's choice); 6–12 pairs, 4–6 courts, 8 pairs the norm; odd
count → one bye per round, counts as a win, never twice; standings wins →
Buchholz → point difference; CS-style high v low inside a record group; no
late joins or withdrawals; one game per match; playoffs with nobody sitting
out (groups of four; remainder 2 = two-game series; remainder 3 = ladder);
organizer decides the number of rounds; document for the iOS app.

- Pure engine src/lib/swiss/engine.ts: standings, firstRound, nextRound
  (exhaustive matching ≤10,395, cost: Σ win-diff² → float rank distance →
  Σ rank products; one-round look-ahead so 6–10 pairs can always finish a full
  round robin), byes, playoff shape/waves/final places. 37 unit tests incl.
  property tests over thousands of simulated nights for 6–12 pairs.
- Server: swiss/actions.ts (draw round, start playoffs, draw finals; organizer,
  session lock, audit), history.ts, guards.ts (results lock once a later stage
  exists; wired into score entry, 0–0 clear, void/restore), view.ts.
  Existing code: generators/rebuild/custom rounds refuse Swiss; roster and
  partners lock at round 1 (requireMutableRoster); setPartner allows Swiss;
  create/edit/copy validate 4–6 courts and 12–24 players; copy carries pairs.
- Migration 0018_sloppy_gorgon: session_format 'swiss', sessions.swiss_seeded,
  swiss_byes (cascade with round), swiss_playoff_games (cascade with match).
- UI: SwissControls (play console), SwissPanel (final places, playoffs, table,
  rounds grouped by record, byes) on play page and Standings tab; Matchups
  labels each playoff game; "Next free court" for games beyond the courts
  (Swiss-only flag on getAllRounds — Codex's audit pins the plain court number
  elsewhere); format order Regular, Balanced, Gender, Fixed, Swiss, Mini MLP,
  Custom; create/edit defaults (4 courts, 16 players) and limits hint.
- Strings in all three languages; release notes v1.9 (notes.v19.swiss,
  notes.v19.formats). PORT.md §4.8 + data model, new PORT-v1.9.md, PROJECT.md.
- Checks: 488 tests incl. all 24 dev DB workflows (new swiss/
  workflow.integration.test.ts: 8 seeded pairs end-to-end with every lock,
  7 random pairs with byes and ladder, 12 pairs on 4 courts with waiting games
  and Back to setup, create validation). Typecheck, lint, build pass.
- Browser (dev, dev_ana): create form order/defaults/hint; play console pair
  readiness, partner picker, seeded round 1 on courts 1–4, roster card hidden,
  rounds 2–3 grouped 1–0/0–1 and 2–0/1–1/0–2 (1v4, 2v3), playoffs primary after
  3 rounds, semis and Places 5–8 labels, finals Gold/Bronze/Places 5–6/7–8,
  final places with medals; 375px no overflow; zh-Hant headings. Game rows
  changed to one pair per line after names truncated on a phone. Fixture
  session and four temporary dev_ accounts purged (cascades verified empty).
- Released. Remote main was 6f22afa; rollback tag backup/v1.9-before-swiss
  (6f22afa) pushed. Sanitized production backup before migrating:
  local-backups/v1.9-swiss-backup-1791249615600.json (124 players, 27 sessions,
  641 matches, 1,908 rating events; no PIN hashes/tokens/settings). Migration
  0018 applied to production; verify snapshot
  local-backups/v1.9-swiss-verify-1791249633966.json shows all ten source/cache
  tables unchanged, swiss_seeded false everywhere, both Swiss tables present and
  empty, 'swiss' in session_format. Script: .scratch/v19-swiss-release.mjs.
  8e2e6a4 fast-forwarded to main and pushed; GitHub status success; /notes 200
  with the v1.9 note ~50 s after push; home 200; /api/dev-login 404; the Oct 3
  Mini MLP renders on all three tabs. No production Swiss session or test data
  was created. Rollback: the tag restores code, but the additive migration can
  stay; inspect for Swiss sessions before any schema rollback.

## Released: v1.8 optional random Mini MLP mixed opponents — Codex, 2026-10-04

Branch codex/v1.8-random-mixed from b6d99a4. User requested matching pair
numbers by default, with an organizer option to randomize mixed opponents.

- Team/lineup setup saves Same pair number or Random for each team matchup.
  Random chooses aligned A1–B1/A2–B2 or crossed A1–B2/A2–B1 with equal chance,
  independently for each new encounter, including semifinals and gold/bronze.
  Partners and opening pairs stay fixed. Persist the result when drawing games;
  do not reroll on refresh. Random mode need not balance the two mappings.
- Migration 0017_parallel_rachel_grey.sql adds default-false booleans
  sessions.mlp_random_mixed and mlp_ties.mixed_crossed. Existing sessions stay
  aligned, including later playoff generation. No existing game or rating edits.
- Mode changes share the locked save-teams transaction and permission checks;
  reject once rounds exist and audit changed preferences. Copy (both kinds) and
  Back to setup preserve it; the latter permits a new choice before redrawing.
  Crossed game labels show 1 vs 2 / 2 vs 1; mlp_game identifies team A's slot.
- Files: schema/migration; MlpSetup + management page; mlp rules/actions;
  getAllRounds labels; session create/copy; all dictionaries and v1.8 release
  notes. PROJECT.md, PORT.md and PORT-v1.8.md describe native/shared handoff.
- Checks: 427 standard tests, all 20 opt-in development DB tests, typecheck,
  lint and production build pass. Matrix covers all 4/5/6 team and court counts,
  default/aligned-random/crossed-random modes, actual persisted pairs through
  playoffs, no court/player conflicts, permissions and post-draw edit rejection.
  Extended Back to setup preservation/change test separately passes.
- Browser: default selected; changed mode disables drawing until saved; save
  and reload preserve it. Generated six-team/five-court synthetic session:
  60 games, 15 encounters (9 crossed), 10 games/player, zero collisions, all
  saved pairs preserved. A second read after reload matches the entire schedule.
  Fixtures removed; development server stopped. Screenshot:
  .scratch/v18-random-mixed-setup.png (ignored).
- Development migration applied. Sanitized production backup before release:
  local-backups/v1.8-mixed-backup-1791131763315.json. Contains ten source/cache
  tables, excluding PIN hashes/auth tokens/settings/audit secrets. Remote main
  was b6d99a4 before publication. Rollback tag backup/v1.8-before-random-mixed
  pushed to origin. Implementation commit 3ede1a9 fast-forwarded and pushed
  to main. Production migration 0017 succeeded; a fresh read verified every
  existing row in all ten tables unchanged, with both new booleans false.
  Post-migration snapshot: local-backups/v1.8-mixed-verify-1791131825167.json.
  Vercel deployment Cc7pnonfrkJGzxVyjEMdbS6j2y3J reports success. Public notes
  return 200 with the random-mixed addition and v1.8; existing Mini MLP detail
  remains accessible. No production test session, redraw or score was entered.
  Active checkout main. This documentation-only follow-up records the release.

## Released: v1.8 automatic Mini MLP draws and result notes — Codex, 2026-10-03

Branch codex/v1.8-mlp-draws from ab284ad. User confirmed 2 points/win, 1/draw,
0/loss, then explicitly requested automatic exact RR draws and organizer
overrides in Manage matches & players. Rating review only; no retuning authorized.

- All four valid games, 2–2 and equal total points => automatic RR draw unless
  an organizer winner is stored. Playoff exact ties still require a winner.
  Standings show W–L–D/Pts and explain scoring/override rules in all languages.
  RR readiness accepts draws; 2/1/0 points precede existing tiebreakers.
- Organizer/superadmin can retain/revert to Draw or pick a DreamBreaker winner
  and save a trimmed optional note, max 500 characters. Public result cards show
  the note as escaped text. Session locks and ownership checks protect writes.
  Downstream playoffs block changed outcomes; note-only edits remain allowed.
  Score edit/clear/void/restore clear override and note together.
- Migration 0016_youthful_talisman.sql adds only nullable mlp_ties.decision_note.
  No stored draw flag, backfill, personal rating change or new DreamBreaker game.
  Existing sessions work immediately. Owner closed the event during the release
  interruption; preserve its closed state. Organizer controls work after closure.
- All formats: Matchups Hide scored matches checkbox below avatar filters,
  unchecked by default; intersects selected players, hides completed/voided
  cards, preserves round order/numbers, hides empty rounds, handles refreshes.
- Code: mlp rules/actions/guards/queries; MlpBoard + new MlpDecision; Schedule
  + schedule-filter; schema/migration; three dictionaries and v1.8 notes.
  PORT.md, PORT-v1.8.md and PROJECT.md document the independent iOS behavior.
- Verification so far: 425 standard tests; 20 opt-in development DB workflows;
  typecheck/lint/build pass. Real DB tests cover draw seeding, permissions,
  override/revert/note validation, clear/void/restore, playoff winner requirement,
  downstream locks, court/team matrix, backup and setup flows. Browser confirms
  override changes standings, restore-to-draw, public note visibility and filter
  hiding/restoring 60 cards. Final review caught a translation-key collision
  between tournament draw and tied result; split resultDrawConfirm from existing
  drawConfirm so schedule creation keeps its original confirmation wording.
- Read-only production review: today's 60 games/24 players/15 encounters include
  two exact ties (36–36 and 34–34). Computed W+L+D=5 for every squad. Replay of
  445 rated games/1,780 player events matches current ratings exactly, max event
  float difference 1.11e-16. Local-only report .scratch/v18-rating-review.md and
  JSON details. Main concern for discussion: a self-reseed can reset reliability
  for a long-time player, retaining high K despite substantial match volume.
  Personal rating formula, epochs and records remain untouched.
- Migration 0016 applied successfully in production before the interruption.
  Automatic approval review then failed on the verification call because its
  account usage limit was reached; that call did not execute. Resumed after the
  user's explicit continuation. Pre-migration backup:
  local-backups/v1.8-draws-1791073846254.json. Rollback ref:
  backup/v1.8-before-draws at ab284ad. Implementation commit f83772f.
- Post-migration audit: new normal activity added four accounts/seeds, two
  sessions and 36 scheduled games; the owner closed the target. No prior source
  rows changed except that session status, no matches/seeds were deleted, and
  MLP teams/encounters remained identical apart from the new nullable column.
  Rating caches had been rebuilt (fresh event IDs/decayed stats) but all original
  rating-event values and current ratings were unchanged; full replay still
  matches. Never restore a pre-migration snapshot over this later activity.
- Explicit closed-session workflow extension passes; typecheck passes again.
  Browser verifies controls remain available on the closed development fixture.
  The closed browser fixture also accepted a DreamBreaker override and showed
  its saved note. All synthetic browser fixtures removed; development server stopped.
- Published implementation f83772f plus closed-session checks bf54bf6 to main.
  Vercel deployment EhDcD8EATUGXgCE7ao26Pa2ToAom reports success. Public notes
  return 200 with both additions; production dev-login remains 404. Live browser
  verifies today's closed Mini MLP has W–L–D/points and scoring explanation,
  two organizer decision/note controls, and a functioning Hide scored matches
  filter. No real result/note was entered in verification and no session reopened.
  Proof: .scratch/v18-draw-standings-live.png (ignored). PORT-v1.8.md is current.
  Active checkout main. This documentation-only commit records final verification.
  Product work is complete; rating policy review awaits the owner's decision.

## Completed: October 3 Mini MLP moved from five to six courts — Codex, 2026-10-02

Owner requested updating the already-generated 24-player event. Target remains
8dd364e2-33f6-4459-82f2-f5df2897bfa8, HUI's "Mini mlp", October 3 at 2 PM Chicago.
It was live, with six complete teams, 15 encounters, 60 scheduled games, 12 rounds,
no scores/edits/voids, no rating events and no playoff rounds. All four explicitly
saved category pairs were valid. No replacement event was needed.

- Applied the existing six-court planner to this unplayed draw in one locked
  transaction. Courts are now 1,2,3,4,5,6; round robin is ten full rounds. Retained
  the event, all 60 match IDs, 15 encounter IDs, team IDs/names, every saved lineup,
  player assignments, signup rows, and first ten round IDs. Reassigned only the
  pending games' round/court/chronological timestamps, encounter order/block, and
  court fields. Removed the two now-empty surplus rounds. All games remain unscored.
- Every squad meets all five others exactly once. Every player plays ten games;
  no byes in the six-court RR. Opening doubles precede mixed doubles, no court or
  player is double-booked, and a squad never faces two opponents in one round.
  Existing 1v4/2v3 and gold/bronze playoff rules remain unchanged.
- Ignored conversion script: .scratch/mlp-six-court-conversion.ts. Modes plan,
  rehearse, apply, verify. Hard-coded production event/date/owner guards, full
  sanitized backup, session advisory lock plus row locks, abort on any scoring
  activity or source changes. Preserves A/B assignments, so existing partner
  choices and any game links still identify the same participants. Audit action
  mlp.change_courts_unplayed records Jason's explicit request.
- Rehearsed the exact SQL conversion against synthetic, anonymized development
  fixtures based on the saved pair structure; compared all persisted rows with
  the expected result, then rolled back and confirmed fixture cleanup. All 68
  focused schedule/independent audit tests passed. Production was never used for
  test scores or a trial mutation. After commit, a separate read verified all
  planned fields and unchanged unrelated data across all ten backed-up tables.
- Backup immediately before apply (no PIN hashes/tokens/settings):
  local-backups/oct3-six-courts-before-apply-1790999349292.json. Plan/expected-output
  manifest: local-backups/oct3-six-courts-manifest.json. Do not restore a snapshot
  over subsequently recorded scores; inspect current state before any recovery.
- Live browser confirms 24/24 players, courts 1–6, ten round headers, 60 match
  cards and ten appearances of each court. Proof (ignored):
  .scratch/oct3-six-courts-confirmed.png. Organizers/players should refresh any
  already-open Matchups page. No product code/schema/release-note changes;
  version stays 1.8 and no iOS behavior update is needed for this one-time data edit.

## Completed: BoRong login moved to rongbo — Codex, 2026-10-02

Owner requested a replacement login, then specified lowercase `rongbo`. The old
account had eight matches, one signup, one seed and eight rating events. Renamed
the existing player identity to preserve every linked record and profile field,
including avatar, rather than deleting/recreating its database ID. The requested
PIN was reset separately; no credentials are included in this handoff. Revoked
the prior sign-in and cleared failed attempts for both names. Audited the change.

Read-only audit found six attempts under rongbo while the account was still named
BoRong; three were recent failures. This supports a possible username mismatch,
not a diagnosis of her phone. Backup (no PIN hashes/tokens):
local-backups/rongbo-recovery-2026-10-02T22-46-13-747Z.json.

Verified all profile fields except login name and PIN were unchanged, and all
linked record snapshots matched. A fresh public login-form POST returned 303 to
/me; the isolated session loaded the authenticated rongbo profile with HTTP 200.
Then logged out and verified that the same test session could no longer access
/me. Live profile also shows lowercase rongbo and eight matches. Ignored proof:
.scratch/rongbo-recovery-confirmed.png. The old BoRong login no longer exists.
No application code, rating equation, release notes, or port behavior changed;
version remains 1.8. No follow-up implementation remains.

## Released: v1.8 Mini MLP court extension — Codex, 2026-10-02

Branch codex/mlp-six-courts from main 7428143. Reviewed Claude's v1.8 and
the preceding explicit lineups, bronze/rest balance, search, Back to setup,
0–0 clearing and Copy with players releases before editing. Version stays 1.8.

Completed and deployed. Main/origin/main contain release b6b8b8c (implementation
b4b1a42 plus independent tests). Vercel deployment 3uy3qNu81x29fe2sQ4FU47qiYKWh
reports success. Public home and /notes return 200, the new court note is live,
and /api/dev-login remains 404. No migration needed. Active checkout: main.
The final documentation-only commit records verification; no task remains open.

- Mini MLP accepts 4–6 courts; other formats keep their four-court cap.
  Shared sessions/limits.ts applies to create/edit forms, server validation,
  and copying. Copies retain all five/six court labels. An edit's UPDATE now
  checks status=open atomically so a concurrent Start cannot change drawn courts.
- New pure mlp/schedule.ts: preserves all four-court schedules; six teams on
  five courts use 12 full waves, on six courts 10. Five-court construction:
  three four-wave blocks, each with a different pair of squads on court 5
  playing four games sequentially; remaining squads play two opponents on
  courts 1–4. Each squad faces every opponent once, each player plays ten
  games/rests two waves, all saved category lineups are preserved.
- Four/five squads keep four active courts and their existing bye order;
  any extra booked courts stay free. Playoffs still use courts 1–4: two waves
  of 1v4/2v3, then two waves of gold/bronze. No extra-team expansion.
- appendSchedule persists explicit per-game waves/courts; never derive a wave
  as block*2 for the five-court layout. Monotonic playedAt per wave is retained.
  No schema migration, rating retuning, or historical draw rewriting.
- UI hints explain sequential court 5 / spare courts, in all three languages.
  v1.8 release note added; PORT.md, PROJECT.md, PORT-v1.8.md updated, and the
  v1.7 handoff points to the amendment. Superadmin permissions already apply
  equally to multiple accounts; stale single-owner comments/docs corrected.
- Checks: 365 standard tests pass; all 20 opt-in development DB workflows pass
  (15 MLP tests on final rerun, five setup tests from initial run). Covers all
  nine team/court combinations, incomplete 23/24 roster, saved pair integrity,
  collision-free courts/players, scoring/ties, seeding, gold/bronze, copy/edit,
  Back to setup, backup structure and atomic rating replay. Initial backup test
  expected the old 20 waves; corrected to 16 for five courts and reran MLP.
  Typecheck, lint, production build pass. Browser: saved six courts, restored
  five, started a synthetic session and generated the draw; Matchups displayed
  all 12 rounds with five courts each, the fixed lineup on court 5, and the
  sequencing hint. Development browser fixtures removed after verification.
- Production target identified unambiguously: HUI's OPEN "Mini mlp",
  2026-10-03 14:00 America/Chicago, id 8dd364e2-33f6-4459-82f2-f5df2897bfa8.
  Read-only audit: four courts, 23/24 players, no saved teams/draw/results.
  The other three closed Mini MLP sessions are tests and must stay untouched.
  User additionally explicitly requested promoting HUI to Jason's superadmin
  role, with no public release-note mention. Backup and guarded update script
  are ignored under .scratch/ and local-backups/, exclude PIN hashes/tokens.
- Local code commit: b4b1a42. Rollback tag: backup/v1.8-before-mlp-courts
  at 7428143. First publication attempt never executed: automatic approval
  review hit an account usage limit. User then requested continuation and an
  independent agent's additional tests. Git fetch now succeeds; main and
  origin/main remained 7428143 until the successful release recorded above.
- Independent agent Hooke authored independent-audit.test.ts (56 tests), then
  hit its account usage limit before supplying a final review verdict. Parent
  reviewed and executed the suite successfully: all nine team/court combinations,
  576 ordered lineup assignments per team position, all 720 six-team orderings,
  randomized lineups, chronological collision/overlap checks, frozen four-court
  compatibility, real actions with mocked persistence, playoffs and UI boundaries.
  These supplement, not replace, the earlier 20 real development DB workflows.
  Final regression: 421 standard tests pass; typecheck and lint pass. Production
  build passed on b4b1a42; only independent tests/documentation added since then.
- Owner-requested BoRong account recovery completed through the existing scrypt
  implementation. Verified exact active player account; stored hash verifies the
  requested PIN, prior sign-in sessions revoked and eight old login-attempt rows
  cleared; audit entry attributes recovery to Jason. No credentials committed.
  The normal reset form rejects sequential PINs; this was a one-time explicitly
  requested override, not a change to public PIN validation. No active lockout
  existed at the read-only audit. No match/rating records changed for recovery.
  Do not claim a completed browser sign-in: verification was hash + account/rate
  checks, not impersonating the player in the UI.
- Production changes completed after successful deployment and a fresh sanitized
  backup: local-backups/v1.8-courts-before-2026-10-02T21-52-43-580Z.json.
  HUI's October 3 session now has courts 1,2,3,4,5; HUI and Jason both have
  superadmin. Both changes are audited under Jason. The role change is deliberately
  absent from public revision notes. No real draw generated or test scores entered.
  Comparison of all ten backed-up tables is identical after excluding only the
  requested HUI role and target session's court fields; 549 matches, 127 seeds,
  1,540 rating events and all existing team lineups remain unchanged. This snapshot
  was taken after BoRong's recovery and excludes PIN hashes and auth tokens.
  Browser confirms Sat Oct 3, 2 PM, courts 1–5. Screenshot (ignored):
  .scratch/v1.8-tomorrow-courts.png.
- Organizer readiness: still 23/24 confirmed, zero saved teams and no draw. HUI
  must add the last player and save all six teams/four category lineups before
  generating the real schedule. The software has been rehearsed with synthetic
  complete rosters; do not describe this incomplete real roster as already drawn.
- Recovery note: the rollback tag restores the preceding code. Before any
  rollback, inspect whether a five/six-court draw has since been played. Do not
  blindly restore four-court settings on a draw using court 5/6 or restore a
  stale snapshot over new scores. If new-court games exist, preserve the new
  validation and stored schedule while fixing forward. Current pre-release
  target has no draw, so its two court fields are still independently reversible.

## Released: v1.8 — Claude, 2026-09-30

Branch claude/v1.8 from main 425cf18. Version bumped to 1.8.

- Dropped by the user after discussion: a one-off "special event" (清华 vs 交大,
  2026-11-07, 10 teams of 6, pipelined 10-court schedule). Not built; nothing
  remains in code. Its input screenshot folder `special event/` is git-ignored.
- Format picker order (create and edit): Mini MLP now above Custom. Server-side
  format lists are validation sets only and were left unchanged.
- Matchups: your own name reads "You (username)" / 你（username） instead of a
  bare "You", on score cards, read-only rows and voided cards. The old
  common.you key was replaced by common.youNamed so no caller can miss it. The
  player-filter chip still says "You"/"我" (schedule.filterYou) by choice.
- Release notes v1.8 (notes.v18.youNamed, notes.v18.formats) in all three
  languages; PORT §4 order and §7 layout note updated.
- Checks: 351 tests pass, typecheck, lint, build. Browser (dev): create form
  order Regular, Balanced, Gender, Fixed, Mini MLP, Custom; dev_cara (zh-Hans)
  sees 你（dev_cara） on read-only rows; dev_ana sees "You (dev_ana) & dev_ben"
  on score cards; Me shows version 1.8.
- Released: c7aac01 fast-forwarded to main and pushed. GitHub commit status
  success; public /notes (HTTP 200) showed version 1.8 and its notes about 60
  seconds after push. Code-only, no migration. No work remains on this branch.

## Released: Back to setup with a draw, 0–0 clearing, Copy with players — Claude, 2026-09-28

Branch claude/setup-and-copy-players from main 32eb7e9. Version stays 1.7.
User decisions (asked and answered): Back to setup for EVERY format, organizer
only, only while no score exists; a mistaken score is cleared by the organizer
entering 0:0. Copy gets two options; "with players" copies everyone signed up
(confirmed + waitlist, in order) and also Mini MLP teams/lineups or fixed pairs.

- reopenSessionAction (play-actions.ts): organizer; under lockSession, refuses
  if any match is non-scheduled or has a score (err.resultsExist); deletes
  matches, mlp_ties, rounds; live→open; audit session.back_to_setup. Signups,
  mlp_teams, partner pairs kept.
- saveScoreAction: 0–0 by the organizer (canOrganizeSession) clears a completed
  match to scheduled, nulls scores/enteredBy/editedAt, audit match.clear with the
  old score; guardMlpResultChange applies; others get the tie error. MatchCard
  canClear prop (play console always; session page for organizer) turns Save
  into "Clear score" at 0–0.
- ReopenSessionButton now shown whenever live: one tap before a draw, confirm
  when a draw exists, explanation (no action) when results exist.
- Copy: pure copyRoster/teamsCarryOver/pairsCarryOver in sessions/copy.ts; new
  sessions/copy-source.ts (loadCopySource, shared visibility rule, moved from
  the create page). Create page ?players=1; form preselects players (waitlist
  beyond capacity), notes whether teams/pairs carry over, posts copyFrom.
  createSessionAction re-reads teams/pairs from the source, validates against
  confirmed players, inserts in one transaction; invite ids deduplicated.
- Strings in three languages; notes.v17.backToSetup/copyPlayers; startedHint
  updated. PORT §5, §9, v1.6 copy and PORT-v1.7 scope updated.
- Checks: 360 tests incl. all dev DB workflows pass (new copy.test cases and
  sessions/setup.integration.test.ts: regular + MLP back to setup, 0–0 by
  player/other admin/organizer, audit rows, redraw after team edit, copy with
  teams/partial/pairs/waitlist/private source). Typecheck, lint, build pass.
- Browser (dev, dev_ana): finished MLP fixture shows both copy buttons; Copy
  with players preselected 16/16 and "All 4 teams…"; unticking flips the note;
  created session had the 4 teams and lineups; started, drew 24 matches, scored
  one; Back to setup explained; 0–0 showed Clear score and cleared it; Back to
  setup confirmed "Deletes all 24…", returned to open with teams editable.
  Fixtures, four temporary dev_ accounts and test audit rows removed.
- Released: 35bb628 fast-forwarded to main and pushed. GitHub commit status
  success; public /notes (HTTP 200) showed the new notes about 60 seconds after
  push; home HTTP 200. Code-only: no migration, no production data touched.
  No work remains on this branch.

## Released: player search on the play console — Claude, 2026-09-28

Branch claude/play-player-search from main a051e2d. User approved extending
the search below to the play console's "Add someone who didn't sign up".

- src/app/s/[id]/play/PlayControls.tsx AddPlayers now uses PlayerSearch +
  matchPlayers exactly like Edit's Add players (an add clears the box; Enter
  adds the single match). v1.7 note and PORT §7 now say create, edit or run.
- Checks: 348 tests, typecheck, lint, build pass. Browser (dev, dev_ana, open
  "Copy test — main" fixture): "fa"+Enter added dev_fay, tap added dev_cara,
  box cleared and kept focus, section stayed open, 375px no overflow. Test
  signups removed afterwards.
- Released: 0f99eba fast-forwarded to main and pushed. GitHub commit status
  success; public /notes returned HTTP 200 with the updated note about 50
  seconds after push. Code-only. No work remains on this branch.

## Released: player search on create/edit session — Claude, 2026-09-28

Branch claude/player-search from main 25407d0. User asked for a letter search
so organizers can find a player to add; version stays 1.7, note added.

- New src/lib/players/search.ts matchPlayers(): any-part match ignoring case,
  accents and full-width letters; prefix matches first, else list order.
  New src/components/PlayerSearch.tsx input (✕ / Escape clear; Enter picks the
  single match and never submits the create form).
- Used in src/app/sessions/new/SessionForm.tsx (invite grid) and
  src/app/s/[id]/edit/RosterEditor.tsx (Add players). A pick clears the box.
  "Select all" is unchanged (first N of the whole roster).
- Not added to the play console's "Add someone" list (not requested); it uses
  the same pattern and could take the same component.
- Strings search.players/clear/none and notes.v17.playerSearch in all three
  languages; PORT §7 layout note.
- Checks: 348 tests pass (new search.test.ts); typecheck, lint, build pass.
  Browser (dev, dev_ana): create — filter "an", tap pick, "KIT"+Enter picks
  without submitting, "zz" shows no-match, ✕ restores; edit — tap and Enter
  add via server action, section stays open; 375px has no overflow; no console
  errors. Two test signups on the dev "Copy test — main" fixture removed.
- Released: 3d526f1 fast-forwarded to main and pushed. GitHub commit status
  success; public /notes returned HTTP 200 with the player-search note about
  40 seconds after push. Code-only; no migration or data changes. No work
  remains on this branch.

## Released: Mini MLP bronze, rest balance, gender labels — Claude, 2026-09-28

Branch claude/mlp-bronze-rest-labels from main 6169b41. Follows a review of
Codex's v1.7 Mini MLP against the user's request. User decisions: HUI's closed
Oct 3 MLP session is a test (leave it alone); keep up to six teams and revisit
evening length later; add a bronze match, gender labels and rest balancing.
Version stays 1.7 (unreleased-to-users follow-up, same precedent as Codex).

- Bronze: once both semis resolve, one action draws gold (winners, courts 1–2)
  and bronze (losers, courts 3–4) in the same block and waves, so it adds no
  time. No schema change: both are stage `final`; creation order says which is
  gold. New pure helpers finalsOf/semiResults/podium in rules.ts. Board shows
  both cards and a 🥇🥈🥉 podium. Removing an unplayed final removes both.
  A pre-bronze final (single encounter) still reads as gold alone.
- Rest balance: six-team robin order replaced after exhaustive search — max two
  blocks in a row and max one block waiting, versus one squad playing four in
  a row before. Five teams were already at their floor (one bye per block);
  four teams never rest. New draws only; stored draws are never regenerated,
  so the production test session is untouched.
- Gender labels: setup dropdowns show "name (F)/(M)" (nothing for unspecified).
  Information only; no filtering or validation, any mix still allowed.
- zh-Hant: three MLP strings said 準決賽 while the rest of the app (13 places)
  and the same screen's headings say 半決賽; aligned to 半決賽.
- Files: src/lib/mlp/rules.ts, actions.ts, rules.test.ts,
  workflow.integration.test.ts; src/components/mlp/MlpBoard.tsx, MlpSetup.tsx;
  three dictionaries; release-notes.ts (notes.v17.mlpBronze); PORT, PORT-v1.7,
  PROJECT.
- Checks: 343 standard tests pass (new: rest-balance bound, confirmed to fail
  on the old order; semi pairing; gold/bronze/podium; legacy single final).
  All six dev DB workflows pass on pickleplay_dev with 40/56/76-game totals,
  bronze courts 3–4, podium, and remove/redraw of an unplayed final.
  Typecheck, lint and production build pass.
- Browser (dev, dev_ana): 4-team fixture — labels in mixed and opening
  dropdowns, real draw/semis/final buttons, gold+bronze in block 5, podium
  Dinks/Ernies/Kitchen, zh-Hant 銅牌賽; no console errors. Fixture sessions and
  four temporary dev_ accounts purged; dev server stopped.
- Released: dfbc927 fast-forwarded to main and pushed (branch pushed too).
  GitHub commit status success; public /notes returned HTTP 200 with the new
  v1.7 bronze note about 20 seconds after push. Code-only: no migration, no
  production data touched, no rating changes. No work remains on this branch.

## Released: explicit Mini MLP lineups — Codex, 2026-09-27

Implementation branch codex/mlp-partner-review, baseline ef1c9f9; merged to main.
Active checkout main. This resolves the investigation
below: user clarified that organizers choose four category-specific pairs
(men, women, mixed 1, mixed 2), fixed for the session. It is NOT two pairs playing
both opposing pairs. All gender combinations remain allowed.

- New setup explicitly selects opening women/men pairs independently from the
  two mixed pairs. Each wave uses the four squad members exactly once. New
  draws require all four categories; RR and playoffs use the saved selections.
- Additive migration 0015_hot_spirit adds nullable women1/2, men1/2 player FKs.
  Old null rows keep their original opening slots for compatibility. No auto
  changes to existing draws, score history or rating tuning.
- One-time correction UI for entirely untouched old draws: organizer/superadmin
  can review opening pairs, including on closed test sessions. Server rejects
  score/void/entry metadata, rating events, playoffs, changed mixed pairs/roster,
  unauthorized callers or a second correction. Session lock serializes scoring;
  audit records before/after. Match identity/time/court/opponents/status survive.
- Team standings expand all four lineups. English, Simplified/Traditional Chinese
  and v1.7 notes updated; PROJECT, PORT and PORT-v1.7 describe the new rule.
- Checks: 338 standard tests pass; all six development DB workflows pass in
  162 seconds, including complete 4/5/6-team tournaments and independent lineup
  assertions for every RR/playoff game. Typecheck, lint and final build pass.
- Browser: five-team setup saves explicit opening selections, creates 40 games,
  locks the setup, displays all four categories and has no mobile overflow.
  Legacy correction was exercised on a synthetic closed draw: all 40 games
  retained, mixed games bit-identical, status remains closed, correction locks.
  Screenshot: ignored .scratch/v1.7-explicit-lineups.png. Fixture cleaned up;
  temporary browser tab closed and development server stopped.
- Migration applied to development and production successfully after backup:
  local-backups/v1.7-lineups-before-2026-09-27T20-50-06-394Z.json (ignored).
  Snapshot counts: 118 players, 125 seeds, 22 sessions, 222 signups, 204 rounds,
  449 matches, 1540 rating events, 118 stats, 6 MLP teams, 15 encounters.
  Post-migration hashes confirm matches/seeds/events/stats/rounds/encounters and
  existing team fields unchanged. Authentication data excluded from backup.
- Rollback tag backup/v1.7-before-explicit-lineups points to ef1c9f9 and is pushed.
  Release commit 5f73ed9 is on origin/main. Vercel deployment
  H4rQSs3fGHHDT862zVqXy6ZWWTRx reports success; public /notes returns HTTP 200,
  version 1.7 and the explicit-lineup note. No production lineup correction has
  been performed; the organizer chooses opening pairs explicitly in the UI.
  No implementation work remains. This final documentation entry records the
  verified deployment; future agents can start a new task from main.

## Investigated: Mini MLP opening-game partners — Codex, 2026-09-27

Branch: codex/mlp-partner-review, baseline ef1c9f9. Product code unchanged.
User reported that an organizer-selected mixed pair was split in the draw.

- Read-only production audit found one closed six-team Mini MLP session, with
  60 scheduled games and no completed scores. Every game matches the current
  generator; all five designated fixed-pair games preserve the reported pair.
- Cause: opening doubles use w1+w2 and m1+m2 (the two Player 1s / Player 2s),
  whereas fixed-pair games use m1+w1 and m2+w2. After gender restrictions were
  removed, slot order can produce an unintended mixed pair in opening doubles.
  This is a product-rule/setup mismatch, not a saved-pair mutation.
- 15 Mini MLP rule tests pass. Current pair-stability assertions cover the two
  fixed-pair games only; they do not promise one partner across all four games.
- Asked user whether selected pairs must stay together in every game (each
  pair faces both opposing pairs), or whether opening gender doubles should
  remain where possible before the two fixed mixed-pair games. Await that rule
  decision before changing generation, labels, or existing draws.
- No production writes, migrations, release, or rating changes. Audit script is
  ignored at .scratch/audit-mlp-partners.mjs. If rules change, update PORT and
  PORT-v1.7 and test all team counts and playoff stages with independent
  assertions of the selected rule. Existing session has no scores but must not
  be reopened or rebuilt without including that action in the agreed scope.

## Completed: flexible Mini MLP within v1.7 — Codex, 2026-09-26

Baseline e5c8984, implementation branch codex/v1.7-flexible-mlp, merged to main.
Active checkout: main; no active work remains. User requested 4/5/6 teams
and clarified that every gender combination is valid, including all men or all
women. This supersedes the original six-team/gender constraints below.

- Four courts and four players per team remain fixed; capacity=16/20/24 selects
  the count. Complete RR schedules have 6/10/15 encounters and 24/40/60 games.
- Top four still qualify (all teams when there are four). Five teams get one bye
  each. Two fixed pairs and the opening lineups remain locked during play.
- Neutral labels: each fixed pair has Player 1 (legacy w slot) and Player 2 (m).
  Opening doubles pair the two Player 1s and two Player 2s; then fixed pairs play.
- Keep schema, historical matches and the six-team schedule unchanged. No DB
  migration or rating retuning. All three languages, PORT and PORT-v1.7 updated.
- Files: MLP rules/actions/setup/board + new MlpTeamCount selector; session
  create/edit capacity guards, play-page count prop, three dictionaries, shared
  map and both port files. Schema changes are comments only.
- 336 standard tests pass; five opt-in DB workflow tests pass separately on
  pickleplay_dev. Complete 36/52/72-game tournaments checked through finals;
  real profiles cover all-men, all-women, 3+1, 1+3, 2+2 and unspecified gender.
  Tested unique opponents, equal workloads, five-team byes, lineup locking,
  capacity validation, top-four seeding, ties and existing fixed-pair safeguards.
- Browser: edited capacity 5→6→5; create form selects 4 teams/16 players;
  unrestricted 20-option setup saved; five-team draw created 40 games/10 waves.
  Neutral game labels and mobile standings verified without horizontal overflow.
  Added spacing between mobile standings columns. Development preview at
  ignored .scratch/v1.7-flexible-standings.png.
- Typecheck, lint and final production build pass, including the mobile spacing
  adjustment. Synthetic development fixtures cleaned up; dev server stopped.
  Release commit 95e6556 is on origin/main. Vercel deployment
  2DCxjodWpqv93DTrPMvEQ67VP2RL reports success. Production /notes and / return
  HTTP 200; /notes contains the new flexible-team/all-gender text; dev-login
  stays 404. Version remains 1.7 in every language.
- Sanitized production backup saved to ignored local-backups/
  v1.7-flexible-before-2026-09-26T23-05-03-431Z.json: 116 players, 121 seeds,
  21 sessions, 198 signups, 180 rounds, 381 matches; no production MLP teams yet.
  No production data edits or migrations by this task. Rollback tag
  backup/v1.7-before-flexible-mlp points to e5c8984 and is pushed to GitHub.
- Production was in active use: at the final read-only comparison two scheduled
  matches had received their first scores (only status, score_a, score_b and
  entered_by changed). Eight rating events were added accordingly; the seed
  hash was unchanged. Do not restore the snapshot over these legitimate scores.
- Final documentation commit records verification only. Next agent can begin a
  new branch/task; read PROJECT/PORT-v1.7 for the revised slot/count rules.

## Original v1.7 release history (constraints superseded above)

## Completed: v1.7 — Codex, 2026-09-26

Baseline: main 0a9a320 (v1.6), 316 tests / 19 files, typecheck/lint/build pass.
Implementation branch: codex/v1.7-mini-mlp, fast-forwarded to main.
Active checkout: main. Rollback tag: backup/v1.6-before-v1.7.
User authorized implementation, all six review fixes, GitHub push and release.
Production migration 0014 is applied and deployment is verified. No active code
work remains. Next agent: start a separate branch for the next task.

### Mini MLP decisions

- Exactly 6 teams, 4 players per team (2 men + 2 women), 4 named courts.
- Complete single round robin: 15 team encounters, four doubles games each
  (women, men, mixed 1, mixed 2). 60 individual games / 10 games per player.
- Two courts per encounter: gender doubles first, then mixed doubles. At most
  two disjoint encounters at once. The incomplete screenshots are inspiration,
  not the schedule to copy. Do not omit any of the 15 team pairings.
- Top four: 1v4, 2v3, then championship final. No DreamBreaker, no bronze requested.
- Encounter winner: most games won; at 2–2, higher total points across all four.
  Equal totals: organizer explicitly records winner (confirmed by user).
- Each team defines mixed pairs at setup: m1+w1 and m2+w2. User revised the
  earlier answer: no partner changes during the session, even before scoring.
  Pairings lock when the schedule is created and carry through the playoffs.
- Existing personal rating engine applies to individual games only; do not rate
  team-encounter wins a second time. No changes to historical rating constants.

### Also required

1. Preserve fixed pairs in incremental/rebuilt draws; enable live pair editing.
2. Enforce round ownership/void protection/private-preview authorization.
3. Complete backup coverage, including rounds, brackets and profile fields.
4. Publish rating caches atomically and serialize recomputes across requests.
5. Enforce gender restriction ahead of partner rotation, including fallback paths.
6. Refresh PORT through v1.7, and maintain shared agent handoff documentation.

### Validation and release status

Implementation complete. All six findings above are addressed.

- Mini MLP: `src/lib/mlp/`, `src/components/mlp/`, session forms/pages,
  schema/migration 0014, all three dictionaries and v1.7 release notes.
- Fixed pairing and gender constraints: `matchmaking/fixed.ts`, generator/service;
  transaction-protected roster/partner edits in `sessions/actions.ts`.
- Score/void/discard permissions and bracket dependencies: play-actions/MLP guards.
  Private metadata and OG images return generic content.
- Transaction helper, rating replay serialization and complete backup snapshot:
  `db/transaction.ts`, `rating/service.ts`, `db/backup.ts`, cron backup route.
- Added account-deletion explanation for assigned MLP players. Preserved original
  medal positions when a gold match is voided (bronze remains third/fourth).
- Shared map/handoff: AGENTS, PROJECT, README, WORKLOG, refreshed PORT and PORT-v1.7.

Validation (2026-09-26):
- 328 standard tests pass; 3 DB integration tests opt-in and pass separately.
- Real server actions tested on guarded pickleplay_dev: all 72 tournament games,
  exact team ties, locked mixed partners/roster, dependent bracket corrections,
  8-team fixed round robin/rebuild, authorization, backups, concurrent rating
  replay and transaction rollback. Synthetic test data cleaned up.
- Typecheck, ESLint (no warnings) and optimized production build pass.
- Browser verified setup, draw, semifinals, final and standings at mobile width;
  no horizontal overflow. Preview: ignored .scratch/v1.7-mobile-bracket.png.
- Upgraded Next/eslint-config-next from 16.2.12 to patched 16.3.6 after audit
  found critical runtime vulnerabilities (GHSA-2xp9-vwfh-vxw4). Updated transitive
  nanoid. Production dependency audit: zero vulnerabilities. Seven dev-only audit
  advisories remain; no forced major toolchain upgrades performed.

Release safety:
- Local rollback tag backup/v1.6-before-v1.7 points to 0a9a320.
- Sanitized production backup: local-backups/v1.7-before-2026-09-26T18-06-55-666Z.json
  (ignored, never committed); 115 players, 119 seeds, 20 sessions, 190 signups,
  153 rounds, 327 matches, 1,292 rating events and 115 player stats.
- Migration 0014_groovy_rachel_grey applied successfully to development and
  production. Additive tables/columns/enum only; old code remains compatible.
- SHA-256 comparison after migration: match history, seeds, rating_events and
  player_stats all unchanged. No production test sessions or score edits.
- Release commit b9953ce pushed to origin/main, plus the rollback tag.
- Vercel deployment A5cFFxoaiKNHbxAxDQiU2hgTpMFA reports success via GitHub
  commit status. Public /notes returns HTTP 200 and v1.7 Mini MLP content;
  homepage returns 200; /api/dev-login remains 404 in production.
- This final documentation-only commit records verification; product code is
  identical to tested/deployed b9953ce. No additional migration is needed.

Known intentional limits:
- Mini MLP roster/mixed partners lock when the full schedule is generated.
- Upstream result corrections require removing the last unplayed playoff stage;
  results feeding an already-scored playoff remain locked.
- Four games use the same entered score units; traditional/rally scoring is not
  a separate app mode. Exact aggregate ties need an organizer-recorded winner.
- iOS remains an independent app and must preserve its own historical epochs.
