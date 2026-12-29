# PicklePlay — port specification

Everything the web app does, written for someone rebuilding it natively. This
is a description of behaviour, not of the TypeScript: where an algorithm matters
the constants and the formula are given so the result can be reproduced exactly.

The reference implementation is a Next.js web app backed by Postgres. Anything
tied to that stack — server components, Drizzle, Vercel — is an implementation
detail and is called out as such.

**The two apps are independent** — separate databases, separate players,
separate ratings. Nothing here has to match the web app bit-for-bit at runtime;
this is a description of behaviour to rebuild, not a contract to interoperate
with. Where exactness still matters it is for the native app's *own* sake, and
said so explicitly (§3.9 is the one to read twice).

**Deliberately out of scope here:** sign-in (the web app uses a username + PIN
with open sign-up since 2026-11-28; the native app will use email or phone), payment, and
anything about the App Store. Those are noted in §12 as gaps, not specified.

**Reflects web app v1.7 (2026-09-26).** See §16 for the v1.5–v1.7 handoff. §15 lists behaviour that has been
audited and deliberately left alone — read it before "fixing" anything in §3.

---

## 1. What the app is

A private club app for organising doubles pickleball and keeping a rating. One
group, everybody knows everybody, roughly 40 members with 8–20 at any session.

Three things it does, in order of how much they matter:

1. **Rates players** on a 2.000–8.000 scale calibrated against DUPR.
2. **Builds the matchups** for a session automatically.
3. **Keeps the record** — who played whom, who won, how ratings moved.

Mobile-first. Almost all use is one-handed, on a phone, courtside.

---

## 2. Data model

Postgres. UUID primary keys throughout. The load-bearing rule:

> **`matches` and `rating_seeds` are the only source of truth.** `rating_events`
> and `player_stats` are caches, rebuilt by replaying history through the rating
> engine. Never hand-edit them; never read a rating from anywhere else.

### players
| column | type | notes |
|---|---|---|
| `id` | uuid | |
| `username` | text | as typed, for display |
| `username_lower` | text | uniqueness is enforced on this |
| `display_name` | text? | |
| `pin_hash` | text | **replace with your auth** |
| `role` | enum | `player` \| `admin` \| `superadmin` |
| `gender` | enum | `male` \| `female` \| `unspecified` — only decides which ranking table you appear in |
| `avatar` | text? | `preset:N`, a small data URL, or null → colour derived from the name |
| `locale` | text? | null means "never chose", which is different from "chose English" |
| `active` | bool | |

### rating_seeds — append-only
`player_id`, `rating`, `declared_reliability` (0–100), `source`
(`dupr` \| `picker` \| `admin`), `effective_at`, `created_by`, `note`.

One row at signup, plus any later self re-seed or admin correction.

### sessions
`title`, `location?`, `starts_at`, `court_names` (text array — the *names*, e.g.
`["3","4"]`, length is the court count; how they are picked and shown is in §7),
`court_count`, `max_players`, `format`,
`rated` (false = casual, no rating change), `is_private`, `status`
(`draft`\|`open`\|`live`\|`closed`), `notes?`, `created_by`. v1.9 adds
`swiss_seeded` (Swiss: was round 1 seeded by rating). v2.6 adds `team_names?`
(text array: the two names in team vs team, null in every other format) and
`group_pairs?` (int array: how many fixed pairs each team has per group, §4.11).

### swiss_byes, swiss_playoff_games (v1.9)
A bye row per Swiss round with one (`round_id` unique, two player ids; cascades
with its round). A role row per Swiss playoff match (`match_id` primary key,
`kind`, `place`, `leg`; cascades with its match). See §4.8.

### signups
`session_id`, `player_id`, `state` (`in`\|`waitlist`\|`out`), `waitlist_pos?`,
`added_by_organizer`, `attended` (default **true** — organizers only un-tick
no-shows), `partner_id?` (fixed-partner pairing; both rows point at each other),
`side?` (v2.6, team vs team: 1 or 2, null until the player has a team),
`group_no?` and `seat_no?` (v2.6, team vs team with fixed pairs, §4.11).
Unique on `(session_id, player_id)` and on `(session_id, side, group_no,
seat_no)`: a seat holds one player.

### rounds
`session_id`, `index` (1-based), `state`, `stage`
(`robin`\|`semifinal`\|`final`, default `robin`). Unique on
`(session_id, index)`. `stage` is what keeps a medal round (§4.7) apart from the
round robin that seeded it — seeding reads `robin` results only.

### matches
`session_id?`, `round_id?`, `court_no?`, `a1 a2 b1 b2` (player ids — **always
exactly four**), `score_a?`, `score_b?`, `status`
(`scheduled`\|`completed`\|`void`), `entered_by?`, `played_at`, `edited_at?`,
`pair_game?` (v2.6, §4.11).

`played_at` is when the match was drawn, and ratings are replayed by it alone. So
each round of a draw is a millisecond later than the one before (v2.6). With one
time for the whole draw, which game counted first was up to the database. And a
game must not be earlier than the first rating of anybody in it, or that rating
replaces what the game did to them; see §4.11 for where that could happen.

Voided matches are kept, not deleted, so history stays auditable; the recompute
skips anything that isn't `completed`.

In team vs team `a1 a2` are always from team 1 and `b1 b2` from team 2 (§4.10).

> The four player columns have **no cascade delete**. That is intentional: the
> database refuses to delete a player who has played, which is what makes
> "delete duplicate account" safe.

### rating_events — cache
`match_id`, `player_id`, `rating_before`, `rating_after`, `delta`, `k`,
`surprise`, `reliability_at_time`. Unique on `(match_id, player_id)`.

### player_stats — cache
`player_id` (PK), `rating`, `peak_rating`, `reliability`, `half_life`,
`local_matches`, `wins`, `losses`, `points_for`, `points_against`, `streak`,
`provisional`, `self_declared`, `last_played_at`, `recomputed_at`.

v2.3 (migration 0020, display only) adds `evidence_partners`,
`evidence_teams`, `evidence_volume` — each player's decayed evidence totals —
plus `evidence_at` (the replay's timeline end they are measured at) and
`rank_hold` (listed under the enter-60% / hold-50% rule then). Rankings
re-evaluates them at view time (§10). `evidence_at` is null until the first
recompute after the migration, and Rankings then uses the v2.1 rule.

---

## 3. The rating engine

The most valuable part of this app, and the part most worth porting exactly.
It is a simulation of DUPR's *observable behaviour*, calibrated against 17
readings taken from DUPR's own Forecast tool.

Pure function of the event timeline: no clock reads, no database, no randomness.

### 3.1 Scale
`MIN = 2.0`, `MAX = 8.0`, three decimal places in display.

### 3.2 Expected score

```
expectedShare(teamRating, oppRating, d) = 1 / (1 + 10^((oppRating - teamRating) / d))
```

Team rating is the **plain average** of its two players.

```
D_POINTS = 2.05      // the expected point share
D_WIN    = 1.0       // retained but unused while ALPHA = 1
```

### 3.3 Surprise — how the match went versus expectation

```
expected = ALPHA * eP + (1 - ALPHA) * eW
actual   = ALPHA * share + (1 - ALPHA) * won
surprise = actual - expected

share = scoreA / (scoreA + scoreB)
won   = scoreA > scoreB ? 1 : 0
ALPHA = 1.0
```

**`ALPHA = 1.0` means winning, by itself, is worth nothing.** Only the score
matters. This is measured, not assumed — see §3.7. Team B's surprise is exactly
the negation of team A's.

### 3.4 K-factor — how far you move

```
k = max( K_BASE * (1 - reliability)^K_EXPONENT ,
         K_SETTLED / (1 + halfLife / HALF_LIFE_SCALE) )

if localMatches < CAL_MATCHES:        k *= CAL_MULT
if localMatches < SEED_FLOOR_MATCHES: k  = max(k, K_SEED_FLOOR)

K_BASE = 0.98    K_EXPONENT = 1.06
K_SETTLED = 0.188   HALF_LIFE_SCALE = 40
CAL_MATCHES = 5     CAL_MULT = 1.0
SEED_FLOOR_MATCHES = 5   K_SEED_FLOOR = 0.15
```

Two regimes, crossing at about **89% reliability**:

- **Below it**, reliability decides. `k ≈ 1 − reliability`, measured directly.
- **Above it**, reliability has saturated — it can't tell twenty logged matches
  from a thousand — so the *depth of the record* takes over as a floor.
  `halfLife` is the decayed match count (§3.6).

The floor matters: the power law reaches exactly zero at 100%, which would
freeze a fully established player forever. DUPR does not do that.

**`CAL_MULT` is 1.0 — do not reintroduce a first-matches boost.** It was 1.25,
which made `K = 1.23` for a player's first five games: the largest number in the
whole system, sitting exactly where the evidence is thinnest. Nothing in the
DUPR data supports it — the account it was calibrated against was eighteen
matches in — and across 160 real matches every single outlier lived inside that
window. It eventually produced a **+1.269 move in one evening**, a player going
2.50 → 3.77 in eight games. `K_BASE` alone already finds someone's level in a
night or two and *is* anchored to measured forecasts. The constant is kept in
the tuning only so old matches can still replay under it.

### 3.5 Applying it

```
compression(rating, gaining) = sqrt(clamp(room / COMPRESS_BAND, 0, 1))
    room = gaining ? MAX - rating : rating - MIN
    COMPRESS_BAND = 1.5

delta = clamp(k * surprise * compression, -cap, +cap)
    cap = provisional ? CAP_PROVISIONAL : CAP_RELIABLE
    CAP_PROVISIONAL = 0.6    CAP_RELIABLE = 0.5
```

The caps are backstops against nonsense (a score typed as 99–0), **not** working
limits. DUPR itself forecasts +0.411 for a single match, so a tight cap would
contradict the data.

A provisional rating is additionally floored:

```
floor = provisional && PROVISIONAL_FLOOR !== undefined
          ? min(max(MIN, PROVISIONAL_FLOOR), ratingBefore)
          : MIN
after = clamp(before + delta, floor, MAX)

PROVISIONAL_FLOOR = 2.5
```

`MIN` is the bottom of the scale, not a plausible skill level — essentially
nobody real plays below 2.5, and the lowest option the skill picker offers *is*
2.5. Without this a player who had a bad first night landed at **2.063**, six
hundredths off the absolute floor, on eight games of evidence: nothing left
below them, and a first impression of the app that reads as a verdict.

Note the inner `min(..., ratingBefore)`. It is a floor, never a lift: someone
already under it stays where they are rather than being handed points, which
matters because a settled player who fell to 2.2 and then re-seeds themselves
goes provisional again. Once reliability passes, the whole scale is available.

Every delta in a match is computed from the **pre-match** ratings and applied
afterwards, so the order you walk the four players cannot change the result.

### 3.6 Reliability — how trustworthy the number is, not how good the player

Three conditions: **distinct partners**, **distinct opposing pairs**, and
**how much has been played**. The first two are remembered once each with the
time last seen and a weight — diversity, not raw match count, because ten games
with the same three people teach less than six against six different pairs. The
third is there because in a closed group diversity alone saturates almost
immediately; see below.

```
waypoint(x, at60, at100):
    if x <= 0:      0
    if x <= at60:   0.6 * (x / at60)
    else:           0.6 + 0.4 * min(1, (x - at60) / (at100 - at60))

reliability = max(declaredFloor,
                  min(waypoint(partners), waypoint(teams), waypoint(volume)))

PARTNERS_AT_60 =  4   PARTNERS_AT_100 =  8
TEAMS_AT_60    = 12   TEAMS_AT_100    = 24
VOLUME_AT_60   = 24   VOLUME_AT_100   = 72
RELIABILITY_PASS = 0.6      // below this the rating shows a "?"
```

All three conditions must hold, so take the **lowest**. `volume` is the decayed
match count (`halfLife`), the same figure §3.4 uses.

**Why volume is there at all.** Diversity alone is far too easy to satisfy in a
closed group: one nine-player round robin hands you eight partners and eight
opposing pairs, which under diversity-only waypoints was a **70% reliability
from a single night**. DUPR asks for vastly more — the player we calibrated
against sits at 10% after eighteen matches. You cannot reproduce DUPR's numbers
directly, because its reliability reflects a large open pool while yours is
capped by roster size: with nine regulars there are only ever eight distinct
partners to be had. Volume is the one term group size doesn't cap, so it carries
the tail. At eight games a session, production currently shows ~18–20% after one
session, ~38% after two and ~56% after three, reaching settled at around nine —
against a single night before.

If you build a fresh app, **start with these values, not the diversity-only
ones.** The earlier numbers are recorded in §3.9 only because our history has to
keep replaying under them.

Each remembered encounter decays: `weight * 0.5^(daysAgo / 90)`. Same decay
gives `halfLife` = the decayed count of matches played here.

A partner or opponent is worth `UNKNOWN_WEIGHT + (1 - UNKNOWN_WEIGHT) *
min(1, theirReliability / 0.6)` with `UNKNOWN_WEIGHT = 0.5` — a reliable
opponent is better evidence, but an unknown one still counts for something, or a
brand-new group could never bootstrap.

`declaredFloor` is the reliability copied from a real DUPR profile at signup,
trusted at face value in a small group. An admin correction can set it. A
**self** re-seed with no reliability given clears it and wipes the partner/team
books, because changing your own number reopens the question of whether it's
right; a self re-seed that brings DUPR's reliability along (v2.0) sets the
floor at `min(declared, RELIABILITY_PASS)` — reliable, never settled, so nobody
can type 100% and freeze their own number — and keeps the books.

**From v2.0 the floor fades** (`DECLARED_FLOOR_HALF_LIFE_DAYS = 90`, dated
epoch 2026-10-23): `floor = declaredFloor * 0.5^(daysSinceTyped / 90)`. Before
that it was permanent, which made an admin-set or signup 100% a rating that
barely moved however badly it fit the results (HUI, September 2026). Only play
here can hold confidence up; a typed number is a starting statement, not
evidence. Matches before the epoch replay with the permanent floor.

> Two caveats on `declaredFloor` that we have chosen to live with and you may
> not want to inherit unexamined — it is unverified, and until v2.0 it never
> decayed. §15, items 3 and 4.

### 3.7 Why ALPHA = 1 — the calibration

DUPR's Forecast, one match, three accounts at different reliabilities. Xiayu Xu
3.813 (10% reliable) + Sam Yang 3.884 (60%) vs Dezhi Zheng 4.220 (40%) + Alec
Liang 4.369 (100%). DUPR predicted 5.5–11.

| Score (Xiayu's side) | DUPR delta for Xiayu |
|---|---|
| 3–11 | −0.090 |
| 6–11 | **+0.033** |
| 9–11 | **+0.119** |
| 11–9 | +0.206 |
| 11–8 | +0.232 |
| 11–6 | +0.291 |
| 11–3 | +0.411 |

Every one of those is linear in point share (two independent slopes agreed to
0.8871 and 0.8861), **with no step at the win boundary** — 9–11 and 11–9 sit on
the same line. Hence ALPHA = 1.

The same match from the other two accounts gives K at three reliabilities:
`k(0.10) = 0.877`, `k(0.60) = 0.371`, `k(1.00, halfLife 40) = 0.094`. A straight
line through the first two predicts a *negative* K at 100%, which is why the law
is a power with a floor rather than an interpolation.

The current constants reproduce all 17 forecasts to a **mean error of 0.0006,
worst 0.0016**. Keep the regression test.

An independent check fell out of it: break-even point shares measured from
opposite ends of the court (0.3155 and 0.6849) sum to 1.0004.

### 3.8 Recompute from scratch

Every rating is rebuilt by replaying the whole timeline in one chronological
pass — seeds and matches, sorted by time, seeds first on ties. This runs after
every score, edit, void or deletion.

Do **not** iterate the replay. An earlier version ran several passes, feeding
each the previous pass's final ratings, on the theory that late information
should re-score early matches. It doesn't converge on a better estimate; it
drifts toward the degenerate fixed point where the season's net movement is
zero, erasing exactly the improvement the rating exists to show. (4 passes vs 8
diverged by 0.11 over a 20-match season.) Doing that properly needs
Whole-History Rating, which fits a rating *curve* per player — a real upgrade,
not a constant to tweak.

### 3.9 Dated tuning — do not skip this

Because ratings rebuild from history, changing a constant would silently
re-score every match ever played. **Results already shown to players are
theirs.** So the movement constants are versioned by date: a match replays under
whichever tuning was in force the day it was played.

Keep a table of `{ effectiveFrom, constants }` and pick by `match.playedAt`.
Editing an old score must keep its original date (update an `editedAt` field
instead), so a correction stays on the old tuning.

Verify after any change that replaying real history reproduces stored ratings
**bit-identically**. That check has caught real mistakes.

> **Do not copy our epoch table.** It carries five historical entries — the
> original constants superseded on 2026-08-10, diversity-only reliability
> superseded on 2026-08-16, the first-matches K boost superseded on
> 2026-08-31, the DUPR-fitted margin curve superseded on 2026-09-21, and the
> permanent declared floor superseded on 2026-10-23 — which describe *this*
> app's past, not yours. A fresh install has no history to protect, so ship with the
> constants in §3.2–§3.6 as your v1.0 and a single open-ended epoch. Add a
> second entry the first time you retune, and from then on the guarantee is
> yours to keep. The machinery matters; our dates do not.

### 3.10 Starting rating

A real DUPR if they have one. Otherwise a five-step picker:

| Rung | Rating |
|---|---|
| Brand new / first time | 2.5 |
| Beginner — knows the rules | 2.75 |
| Intermediate — consistent rallies | 3.0 |
| Advanced — comfortable at the kitchen | 3.5 |
| Competitive — plays tournaments | 4.0 |

`DEFAULT_RATING = 3.0` for anyone appearing in a match with no seed at all.
The ladder is centred on where this group actually plays; most people honestly
pick the middle rung, so putting it too high starts newcomers above established
members.

Self re-seed is allowed **once every 30 days** and is recorded publicly in the
player's history. From v2.0 it takes an optional DUPR reliability, stored and
applied capped at 60% (§3.6); left blank, the rating goes back to provisional.
Because blank (or 0, which means the same) wipes reliability earned here, the
form asks for a second tap when the player has any to lose, saying what it is
now. The rating box shows the current number as a placeholder, not a prefilled
value: they are entering their DUPR, which is a different number.

---

## 4. Match formats and the generators

Ten formats offered: **regular**, **partner once, face twice**, **balanced**,
**gender**, **fixed**, **team vs team**, **team vs team (pairs)**, **Swiss**,
**Mini MLP**, **custom** — in that order in the picker (v1.8 moved Mini MLP above
custom; v1.9 added Swiss above Mini MLP; v2.4 added partner once, face twice,
§4.9, under regular; v2.6 added both team vs team formats, §4.10 and §4.11, under
fixed). The picker shows those two to superadmins only (§6). Mini MLP uses the
dedicated team model in §16; Swiss is §4.8.
(`king`, `social`, `manual` exist in the enum for old rows; don't offer them.)

Common shape: a round holds one match per court in use;
`seats = min(courtCount, floor(players / 4)) * 4`. Anyone spare sits out, and
sit-outs are shared as evenly as the numbers allow.

### 4.1 Regular round robin — partner everyone once

**That is its only rule** (owner's definition, 2026-12-26). Who you face, and
the order your partners come in, is random: no rating, gender or
repeated-opponent term anywhere. Games and rests are still shared evenly, as in
every format.

The promise is a property of the **whole night**, not of any single round. Nine
players over nine rounds need exactly the 36 partnerships that exist, which
makes it a decomposition of the complete graph; a round picked without looking
ahead can leave a later one with nobody who hasn't partnered yet. So however
many rounds are wanted are solved together, on top of whatever has been played.
Look for the longest run there is, up to 20 rounds, and keep the first ones
asked for: stopping at the number asked for would leave a round added later with
whatever partnerships happen to be over. A new night, a rebuild and one more
round are the same call (`planRegular` in `src/lib/matchmaking/regular.ts`):

1. The open partnerships are the ones used least so far: on a new night, all of
   them.
2. Round by round, choose who rests (most games played rests next; among
   equals, whoever has rested least often), then find a perfect matching of the
   seated players on open partnerships only (backtracking, shuffled order). If
   there is none, try other rests, 8 times in all.
3. Shuffle the teams into games and courts. Nothing is optimised here.
4. Start over, up to 500 times, until the run is as long as it can be. Keep the
   longest found. Once it covers the rounds asked for, stop after 50 tries.
   Six people arriving at once can make every try hopeless, so the whole draw
   also has a budget of a million pairs tried.
5. Rounds still missing? Add one from the per-round generator below, which
   repeats as few partners as it can, and go back to 1.

For every size from 4 to 24 this finds the full rotation (up to 20 rounds), and
on a longer night everyone partners everyone before anyone repeats. Going round
by round instead left pairs who never partnered while others repeated, and after
an arrival or a departure mid-night it repeated a partner in half or more of the
draws. Now a rebuild repeats none for the same people, a swap or an arrival, and
hardly ever after a departure (3 of 58 situations tried with 8 to 17 players).

Until 2026-12-26 this format also spread opponents and kept two men off two
women (v2.3), and from 2026-11-22 to 12-24 it read ratings by accident. The
price of dropping all that, over 40 draws: the pair that meets most meets about
4.3 times instead of 3.3 (8–10 players), 3 to 5 pairs never meet instead of 1,
and with 5 men and 5 women about 3 of 20 games are two men against two women.
§4.4 is the format for the men/women rule, §4.9 the one for even opponents.

### 4.2 Balanced — even team ratings

Per-round randomized-restart hill climbing (200 restarts, pairwise-swap descent)
over a cost function, lower is better:

```
cost = Σ over courts:
    balance  * |avg(teamA) - avg(teamB)|
  + partner  * (partnerCount[a1,a2] + partnerCount[b1,b2])
  + opponent * (the four cross-pair counts)
  + spread   * (max rating on court - min rating on court)
```

```
regular   { balance:   0, partner: 50, opponent: 0, spread: 0, gender:    0 }
balanced  { balance: 100, partner:  6, opponent: 2, spread: 4, gender:    0 }
gender    { balance:  20, partner: 50, opponent: 3, spread: 0, gender: 1000 }
fixed     { balance: 100, partner: -8, opponent: 2, spread: 4, gender:    0 }
```

In v1.7 a gender violation gives infinite cost. The weight is retained for
compatibility but is no longer a finite trade-off. Other ordinary formats do
not read gender. Mini MLP accepts any gender mix, including unspecified gender; its lineup slots are organizer-selected.

**The balance weight has to be large.** At 10 a repeated partnership cost 6
while a rating gap of 0.1 cost 1, so the search gave away half a rating point to
avoid pairing two people twice, and "balanced" produced a mean team gap of 0.13
where 0.001 was available. At 100 a repeat is worth 0.06 of gap: even teams
first, variety as the tie-breaker. Measured over 12 players and 8 rounds the
mean gap is **0.040**, worst **0.130**.

Known trade-off: chasing an even *average* can put a 4.8 and a 3.2 against a 3.8
and a 4.5 — balanced on paper, lopsided to play. `spread` tempers it. If that
proves unpopular, the better answer is tiered courts (strongest four together,
next four together), which gets both.

The old negative fixed-partner weight is a legacy constant. v1.7 uses only
explicit mutual pairs in fixed draws, including added and rebuilt rounds.

### 4.3 Fixed partners

Pairs are **chosen by the organizer before the session starts**, not inferred.
Once they exist the problem changes shape: partners stop being something to
solve for and what remains is a round robin between *teams*.

- Store the partner on each signup row; both rows point at each other.
- Editable while open or live, before a medal bracket exists. Writes are atomic and symmetric; existing matches retain their stored players.
- Anyone left unpaired **does not play**. Pairing is the point of the format;
  inventing a partner is the worse surprise. Show the unpaired count.
- Initial schedule: circle-method round robin between pairs, packed into courts
  without booking a team twice in a round. Eight teams on four courts need seven
  rounds for all 28 distinct opponents; longer schedules repeat complete cycles.
- Added rounds and partial rebuilds: select complete pairs by games played,
  then exhaustively match seated pairs to minimize squared opponent repeats.
  Unpaired/absent members never get an invented partner. New pair assignments
  affect newly generated matches only, never change existing stored matches.

### 4.4 Gender balanced — never two men against two women

Three priorities, and the order is the whole design:

1. **Never MM against FF.** A hard rule, not a preference.
2. **Rotate partners as widely as a regular round robin.**
3. **Then even up the two teams by rating.**

The rule is about the **matchup, not the team**. MM vs MM is fine, FF vs FF is
fine, anything with a mixed team is fine. Only MM facing FF is out.

```
teamGender(x, y) = (x == y and x != unspecified) ? x : null
violates(a1,a2,b1,b2):
    A = teamGender(a1,a2);  B = teamGender(b1,b2)
    return A != null and B != null and A != B
```

A player who left gender unspecified makes their team neutral and can never
trigger a violation. That is deliberate: "unspecified" is also how someone opts
out of the gendered rankings, so it is a real choice and must not be guessed at.

Try the whole-session planner first (`planPerfectSchedule` in `schedule.ts`,
only from a clean slate). It builds a night like §4.1 does, but groups each
round's teams into the games that repeat the fewest opponents, tries 500 whole
nights, and keeps the one whose opponents are spread most evenly: squared error
against the average number of meetings, pairs who never met included. A
first-fit draw had one pair of nine players meeting four times. If its plan has
any MM-versus-FF games, discard that plan and generate rounds with a hard gender
constraint. A valid initial draw is always possible by exchanging one player
on each violating court; hill climbing then rejects any invalid candidate.
Rest fairness is unchanged. With 10 men and 2 women, complete partner coverage
would eventually pair the two women against men; v1.7 sacrifices that partnership
instead. Never display or persist the planner's best-but-invalid intermediate
result as an acceptable draw.

**Balance is third, and it costs the first two nothing.** The first real
gender-balanced night produced seven blowouts in twenty — worse than any other
session — for a structural reason worth understanding before you copy the
design. With only two women present the rule *correctly* refuses to pair them
(that would force a violation), so instead of one weak team you get one weaker
player spread across fourteen of the twenty matches. Combined with inheriting
`balance: 0` from the regular round robin, that is a lot of one-sided games.

So the planner takes an optional rating per seat and adds
`BALANCE_WEIGHT * |avg(teamA) − avg(teamB)|` to the same grouping cost the
gender rule uses, plus the schedule total to the restart ranking. Partner
rotation is untouched — it is a hard constraint settled before that step — and
the gender rule outranks everything at 1e6. The only thing balance actually
trades against is opponent variety. Measured over 30 draws of that real 8M/2F
roster (mean team gap / matches over 0.5 / pairs who never meet, of 45):

```
   0  →  0.372 / 5.7 / 0.6      the night that prompted this
   4  →  0.301 / 4.1 / 1.6
  10  →  0.246 / 2.7 / 2.6      chosen
  25  →  0.196 / 1.5 / 5.5      too far
```

Partnership coverage was 40 of 40 and violations zero at *every* weight. At 25
the worst pair meets four times and five pairs never meet at all, which is
exactly the opponent clustering the search exists to prevent. **`BALANCE_WEIGHT = 10`.**

This is the only format with a rule about gender. "Partner once, face twice"
uses it only to choose between seatings that are equally good (§4.9), and
ratings go to neither that planner nor the regular one.

### 4.5 Custom
Rounds are still generated (balanced weights), but the organizer expects to
rearrange courts by hand.

### 4.6 Suggested round count

For a regular round robin there is an exact right length; offer it and warn when
the chosen number splits unevenly.

```
seats        = min(courts, floor(players/4)) * 4
splitsEvenly = (rounds * seats) % players == 0
gamesEach    = rounds * seats / players
```

Nine players on two courts → 9 rounds, 8 games each, one sitting out per round,
and you partner everyone exactly once.

The box follows the suggestion, which changes with who is here, until somebody
types in it.

**How long the format can keep its promise** (`roundsLeft`) is counted from who
can still partner and meet whom. On a new night that is `floor(n(n − 1) / seats)`
rounds for the regular round robin and the design's length for §4.9. Mid-night
it has to notice that a late arrival has a new partner in everybody but can only
partner one a round: eight players after three rounds have 16 partnerships left,
a ninth adds at most one a round, so 5 more rounds fit and 6 don't. Ask for more
than that and one line says what gives, under the box for a new night, under
"Add another round" and under the rebuild box: "Past 7 rounds, some partners
repeat." For §4.9 the count is only a ceiling once a night is under way, so there
the line shows without a number unless the rebuild keeps the rounds it has.

**A rebuild starts at the number of rounds it replaces** (`rebuildLength`), in
every format, so the night ends when it was going to. It starts lower when the
promise can't be kept that long, and at a whole night when nothing has been
played.

### 4.7 Medal round — how a fixed-partner night finishes

Fixed partners only. It is the one format where a team survives the whole night,
and a bracket between teams that dissolve every round would mean nothing.

- **Semi-finals**: seed 1 v seed 4, seed 2 v seed 3, in that court order.
- **Finals**: the two semi-final winners play for gold, the two losers for
  bronze. Playing the losers off is the point — otherwise they share third.

Two separate actions, not one, because who is in the final *is* the result of
the semi-finals.

**Seeding rules that matter:**

- Seed from **round-robin results only**, so a semi-final cannot reorder the
  seeds that produced it. This is what the `rounds.stage` column
  (`robin | semifinal | final`) is for.
- Seed from **matches actually played**, never from the roster's stored pairs.
  Pairs can be edited between rounds; the bracket must reflect the night that
  happened.
- Order by wins, then point difference, then points scored, then a stable key.
  The last one is not decoration: without it two organizers seeding the same
  night can get two different brackets.
- **Refuse while any match is unscored.** A partial table ranks teams on how
  many games they got round to playing.
- Teams ranked fifth and below are done. A placement match for them is a
  different feature.

Court order carries the bracket, so the labels players see ("Semi-final 1",
"Gold final") are derived from stage plus court, not stored.

Medal matches rate exactly like any other game.

### 4.8 Swiss — fixed pairs, the record decides the draw (v1.9)

Modelled on the CS Major Swiss stage, minus the eliminations: every pair plays
every round. It is an alternative to fixed partners' round robin + medal round,
for nights where a few close rounds beat a full table.

**Setup.** 6–12 fixed pairs (signups.partner_id, mutual, as §4.3), 4–6 courts,
capacity 12–24. Round 1 refuses until every player marked present has a mutual
partner. Pairs, attendance, add/remove and RSVP changes lock once round 1 is
drawn (Back to setup — §5 — unlocks them while nothing is scored). The ordinary
generators, rebuild and custom rounds are refused for Swiss; only the Swiss
controls draw rounds.

**Round 1.** The organizer picks **seeded** or **random**. Seeded orders pairs
by the mean of their two players' current ratings (unrated players count as
3.0), ties by pair key; random is a cryptographic shuffle. Top half plays bottom
half: 1 v 5, 2 v 6, 3 v 7, 4 v 8. With an odd count the last pair in the order
has the bye. Store the choice (web: sessions.swiss_seeded).

**Standings.** Wins (a bye is a win), then Buchholz = the sum of the current
wins of every opponent actually played (byes add nothing), then point
difference, then points scored, then the pair key so the order — and therefore
the next draw — is deterministic. Voided and unscored games count for nothing.

**Later rounds** need every Swiss game so far to have a result. Search every
perfect matching of the pairs without a rematch (≤ 10,395 for 12 pairs, under a
millisecond) and keep the lowest cost, compared in order:
1. Σ (win difference)² — keep records together;
2. Σ |rank difference| over games between different records — when someone must
   move group, move them the shortest way;
3. Σ rank_a × rank_b over same-record games — inside a group, highest plays
   lowest (1 v 4, 2 v 3), CS-style.
Look one round ahead: prefer a draw after which another rematch-free round
still exists. Without it six pairs can strand after three rounds with two
unplayed triangles. With it, 6–10 pairs can always complete a full round robin
in Swiss order and 11–12 pairs reach at least nine rounds. If no draw exists,
tell the organizer to start the playoffs. Hard cap: pairs − 1 rounds (pairs
for an odd count, since everyone also has one bye).

**Byes** (odd counts): the lowest-ranked pair that has not had one, moving up
only if the rest can't then be drawn. Never twice for the same pair. Stored per
round (web: swiss_byes, cascading with the round).

**Court order** is table order, top pair on court 1. A round may have more games
than courts (12 pairs on 4 courts): the extra games are drawn past the last
court and labelled "Next free court"; the round heading counts only real courts.
This label is Swiss-only — elsewhere a court number past the names keeps its
number.

**Rounds.** The organizer decides how many: suggested 3 for 6–8 pairs, 4 for
9–12 (eight pairs over three rounds always ends 3–0, three 2–1, three 1–2, 0–3,
so the top four are exactly the pairs with two or more wins). Playoffs need at
least two Swiss rounds. The play console makes "Start playoffs" the primary
button once the suggested rounds are played.

**Playoffs — nobody sits out.** From the final Swiss order, best first:
- Groups of four from the top: semi-finals (1 v 4, 2 v 3 within the group),
  then winners play for the group's first place (gold for places 1–2) and
  losers for its third (bronze for 3–4).
- An odd count: the last three play a ladder — the two lowest first, then the
  winner plays the highest of the three for that group's first place; the
  first game's loser is last. One pair waits in each playoff wave.
- A remaining two (6 or 10 pairs, or 9 = 4 + 2 + 3): two games against each
  other; more games won, then total points, then the higher Swiss seed.
Shapes: 6 = 4+2, 7 = 4+3, 8 = 4+4, 9 = 4+2+3, 10 = 4+4+2, 11 = 4+4+3,
12 = 4+4+4. Wave 1 (stage semifinal) holds every group's semis, series game 1
and ladder game 1; wave 2 (stage final) every placement game, series game 2 and
the ladder's second game. Each game's role is stored (web: swiss_playoff_games:
kind semi|place|series|ladder, place, leg) because court order can't carry it.
Labels: "Semi-final 1/2"; "Places 5–8 · semi-final 1"; Gold / Bronze final;
"Places 5–6"; "Places 9–10 · game 1 of 2"; "Places 5–7 · ladder game 1".
Round headings read "Playoffs · round 1/2". Final places appear once all decided.

**Locks.** Swiss results can't change once the playoffs exist (they seeded
them), and first-wave results can't change once wave 2 exists — score entry,
0–0 clearing and void/restore all refuse. Discarding the unplayed later round
(the existing last-round discard) unlocks them. Within the Swiss rounds a
correction is allowed: rounds already drawn stay as drawn and standings update.

**Screens.** Organizer: a Swiss card (pair readiness, seeded/random, draw next
round, start playoffs, draw finals — each step says what it waits for). Everyone,
Standings tab: final places, playoffs, the Swiss table (W–L, Buchholz, ±, bye
marker), then every round grouped by the record going into it (1–0 games
together, 0–1 together), a pair that moved groups marked "moved across from
1–1", byes listed. Games show one pair per line so names fit on a phone.

Swiss games rate exactly like any other game; the format adds no rating rule.

---

### 4.9 Partner once, face twice (v2.4, contributed by Alec, 18birdies)

Enum value `opponent` (migration 0021). The rule: partner with everyone once,
and never face the same player more than twice. It is the same on every night,
whoever is playing (owner's definition, 2026-12-26; before that a mixed night
drew like the regular round robin unless its organizer chose otherwise). Ratings
play no part. Planner: `src/lib/matchmaking/opponent.ts`.

The ideal is every pair partnering exactly once and facing each other exactly
twice. That is a *whist tournament*; it exists exactly when players ≡ 0 or 1
(mod 4), because C(n,2) partnerships must be even (two per game), and then
4·C(n,2)/2 opponent slots give exactly two per pair.

- **Exact design.** One base round per n (4, 5, 8, 9, 12, 13, 16, 17, 20, 21,
  24), developed by a group: Z_q (q = n, or q = n − 1 plus a fixed player for
  n ≡ 0 mod 4), or Z_3 × Z_3 for nine (no cyclic design over Z_9). n − 1 games
  each. Seats are relabelled at random and rounds shuffled each draw.
- **The counts in between** (6, 7, 10, 11, 14, 15, 18, 19, 22, 23): a second
  table, `NEAR_BASES`. n rounds, each the base round shifted by one more
  (mod n), on floor(n/4) courts. Its teams all sit a different distance apart,
  never n/2, so no partnership comes back, and every distance is opposed once or
  twice, so everyone meets and nobody meets a third time.
- **Fewer courts than a design round needs** (12 on 2, 13 on 2, 16 on 3):
  lcm(m, c)/m design rounds are cut as a block into rounds of c games by a
  small exact search; at most the last round is short. Counts stay exact.
- **Suggested length** (`planOpponentRounds`): ceil(games / courts) when the
  exact design exists and fits the 20-round cap; else the regular round robin's
  suggestion, brought down to an even split no longer than the design (6 rounds
  for 6 players, 7 for 7, 15 for 15 on 3 courts).
- **Any other length**: simulated annealing over the whole night, with strict
  priorities: even games per player, then partnerships as even as possible
  (nobody twice while a pair has none), then opponent counts as even as
  possible with a third meeting costing extra, then fewest back-to-back rests.
  Moves: swap two seats in a round; swap two whole teams between games; trade a
  game and a rest between two players across two rounds. A night one or two
  rounds short of the design is cut from it straight away, choosing rounds that
  share games evenly, so the missing rounds can still be added. Shorter ones are
  cut from it only if the search breaks a limit. So both limits hold at every
  length up to the design's, for every size up to 24.
- **Longer than the design** the arithmetic runs out, and the play screen says
  so before the draw is made (§4.6).
- **Rebuilds** (`planOpponent`). What has been played can't be moved, and a
  search around it rarely keeps both limits, even for the same people. The rounds
  being replaced already do, so when just as many people are here as they were
  drawn for, keep them: new order, courts shuffled, any newcomer in the seat of
  whoever left. Otherwise search with the partners, opponents and games of the
  played rounds counted in, as many short tries rather than a few long ones.
  Partners still don't repeat, but some pairs may meet a third time: on average
  half a pair after an arrival (at most 5) and two pairs after a departure (at
  most 11, when thirteen become twelve).
- **A round added later** is searched for in the same way. It keeps both limits
  after a night one or two rounds short of the design, but after one three or
  four rounds short it usually can't.
- `coedSeats` still seats a mixed night so that two men face two women as rarely
  as the design allows (2 of 14 games with 4+4, none with 5+5, 6 of 60 with
  8+8). It is a free choice between equal draws and never costs either limit. It
  applies to a whole night cut from the exact design, not to the search.
- First contributed as pull request #1 by Alec (GitHub liangbosdu), whose
  user name here is 18birdies; displayed as "Partner once, face twice" so it
  isn't confused with the rating-balanced round robin.

### 4.10 Team vs team (v2.6)

Enum value `versus` (migration 0022). For a special event between two groups: two
named teams, partners rotating inside each, and every game is one team against
the other. Teammates never face each other. Ratings, men and women play no part.
Planner: `src/lib/matchmaking/versus.ts`; round counts: `plan.ts`; names and
score: `src/lib/sessions/versus.ts`.

- **Names.** Up to 20 characters each, and different. One left blank shows as
  "Team 1" or "Team 2" in the reader's language.
- **Who is on which team** is `signups.side`. On Create the organizer picks the
  team to fill, then taps players into it; tapping somebody on the other team
  moves them over. Anyone who signs up alone or walks in has no team until the
  organizer gives them one on the play screen. Nothing is drawn while somebody
  here has none, because leaving them out would go unnoticed.
- **A match always stores team 1 in `a1 a2`.** The score by team, the name over
  each pair and the check on a hand-built round all rest on that.
- **No changing teams** once a game has the player on the other one, played or
  not. Until the first score the way out is Back to setup.
- **Courts in use**: `min(courts, floor(team 1 / 2), floor(team 2 / 2))`. Uneven
  teams are fine; the smaller one plays more games each, and the screen says so
  ("6–7 games each").
- **The draw** keeps to, the first mattering most: games shared evenly inside
  each team; nobody partners a teammate again while there is one they haven't
  had; everyone meets everyone on the other team, and nobody much more often than
  anybody else; as few rests in a row as possible.
- **Eight a side on four courts for seven rounds** is a stored table
  (`EIGHT_A_SIDE`) with its seats, rounds and courts shuffled every time: 28
  games, seven each, every teammate once, and all eight opponents, 48 pairs
  meeting twice and 16 once. A search doesn't find it.
- **Every other shape** is simulated annealing over the whole night, a second or
  two at most.
- **Suggested length** (`planVersusRounds`): as near as possible to everyone in
  the larger team partnering each teammate once, `n(n − 1) / 2 / courts` rounds,
  with games even inside both teams if any length allows it. 7 for eight a side
  on 4 courts, 8 on 3; 5 for six a side on 3; 3 for four a side on 2.
- **What the screen promises.** "Everyone partners each teammate once and plays
  everyone on the other team" is said only for equal teams when `rounds × courts
  = n(n − 1) / 2`. Five a side on two courts is the exception: somebody always
  misses an opponent there. The tests draw every size it is said for.
- **Rebuilds and added rounds** count the played rounds in. A rebuild starts from
  the rounds it replaces, with a newcomer in the seat of whoever left their team:
  the same people keep the perfect draw, and with eight a side one substitute
  still leaves nobody partnering twice. Draw a night in one go: rounds added one
  at a time don't look ahead, so the last ones may repeat a partner.
- **Two phones.** A draw is saved only if everybody is still on the team it was
  made for. Otherwise a player moved in that second would have games for the team
  they had just left.
- **The score.** Each win is one for the team. Most wins first; level on wins,
  the most points scored; level on both, a tie. Voided games don't count, and a
  finished session has no "games left". It sits above the players' table on
  Standings and on the play screen, on the Session tab as "Red 15–13 Blue" (team
  1 first), and in a shared link once the session is finished.
- **Copying** brings the names; Copy with players also brings the teams. A finished
  team event has the Copy buttons for superadmins only (§6).

### 4.11 Team vs team with fixed pairs (v2.6)

Enum value `versus_pairs` (migration 0023), "Team vs team (pairs)" on screen. The
same kind of event when partners are fixed: each team has the same number of pairs
in Group A and, if there is one, in Group B, and every pair meets each pair in the
other team's same group once. Names, the score by team and "`a1 a2` is team 1" are
as in §4.10. Timetable: `src/lib/matchmaking/pair-games.ts`; who is in which pair:
`src/lib/sessions/lineup.ts`; the games: `src/lib/sessions/pair-draw.ts`.

- **The size** is `sessions.group_pairs`, 1–8 pairs a group: `{4,6}` is four pairs
  in Group A and six in Group B, on each team. Players (40), games (4² + 6² = 52)
  and rounds follow, so the forms show those three numbers instead of asking.
  One to six courts.
- **A seat** is `signups.side`, `group_no` and `seat_no`. Seats 1 and 2 are the
  group's first pair, 3 and 4 its second. On screen: "Red A1".
- **The timetable follows from the size and the courts alone.** As few rounds as
  they allow, `max(ceil(games / courts), pairs in the larger group)`; nobody plays
  three rounds running if it can be helped, and twice running is rare and shared
  out; nobody waits long, starts late or is done early; a short round comes last;
  and a pair that plays twice running stays on its court where it can. The same
  size always gives the same timetable, so people see it before there is a single
  name, and **it must not change from one release to the next** (a test holds it).
- **Courts don't wait for each other.** The match list says so: "When a court is
  free, start its next game." In a simulation of 4 + 6 pairs on five courts with
  games of 13 minutes, that takes 170 minutes; waiting for every round takes 202.
- **4 + 6 pairs on five courts** is a stored table (`FOUR_AND_SIX`): eleven rounds,
  Group A all at once in rounds 2, 5, 7 and 9, each Group B pair twice running
  exactly once and nine times out of twelve on the same court, nobody waits more
  than two rounds, and 1 v 1 and 2 v 2 come last.
  Every other size is simulated annealing, half a second at most, and remembered.
- **Games follow the pairs** (`syncPairGames`). Every game has its own place in the
  timetable and keeps its name in `matches.pair_game`: "A1-A3" is team 1's A1
  against team 2's A3. It is there as long as both pairs are complete, and played
  by whoever is in them now. A result freezes it. So a pair that fills up late
  finds its games in their places, a substitute has all that is left for the pair,
  a cleared score puts the pair's current players in, and nobody else's game ever
  moves. The first try drew the unplayed rounds again instead: every late pair
  would have moved games people were already waiting for.
- **When somebody comes into a game, every unplayed game gets a new `played_at`**,
  each round a millisecond after the one before. Otherwise a player who signed up
  after the draw would have games from before their first rating.
- **After the end nobody can be moved**, so a score cleared then leaves the game
  with the four who played it.
- **Changing who plays.** Tap a seat and pick a name. Somebody who isn't signed up
  is signed up; two people who both have a seat swap; a seat can be opened, which
  takes the pair's unplayed games off until somebody is in. Refused: a player who
  has a result for the other team, even a voided one, because it can be restored;
  and a seat that changed on another phone in the
  meantime (the request says who was seen in it). A seated player with games can't
  leave on their own; the organizer gives the seat to somebody else first. A game
  that is over but has no score yet still follows the pair, so the screen asks to
  enter finished scores before putting a substitute in.
- **There is nothing else to draw**: adding, rebuilding and discarding rounds,
  rounds by hand and medal rounds are refused.
- **Round numbers are the timetable's** (elsewhere they are positions, §5).
- **Standings**: the score by team, then each group with its own score and its
  pairs by wins, point difference, points scored. A record belongs to the pair,
  whoever played for it.
- **Copying** brings the size and the names; with players also everyone's seat.
  Whoever has a seat comes first, so nobody in a pair ends up on the waitlist.
- **The play console shows the match list from Matchups** once the games are drawn,
  with its "Hide scored matches" box: fifty score cards were 23 phone screens.

## 5. Session lifecycle

```
open  ──start──▶  live  ──end──▶  closed
  ▲                 │
  └─── reopen ──────┘   (while no game has a result — v1.7)
```

- **open** — people sign up; the organizer edits details and sets fixed pairs.
- **live** — details lock, matches get built, scores get entered.
- **closed** — a record. Scores can still be corrected by the organizer.

**Back to setup** (reopen, v1.7; organizer only). Before v1.7 it required zero
rounds, so a draw made too early — or a Mini MLP draw whose teams locked with it
— could only be escaped by deleting the session. Now it works while no match
has a *result*: no score and no void (a void records that a game happened). It
deletes every match, round and MLP encounter under the session lock (score
entry takes the same lock), sets the session back to open and audits
`session.back_to_setup` with the number discarded. Signups, Mini MLP teams and
lineups, and fixed pairs are kept. The button asks for confirmation when a draw
exists; with results it only explains how to clear them (below).

**Raising the player limit promotes the waitlist** (v2.0): editing `max_players`
upward moves waiting players in, in join order, under the session lock — the
same promotion that already ran when someone dropped out. **Fixed partners
needs two pairs** before any round is built; the request is refused rather than
stored as an empty round. **Discarding a round** is only offered on a live
session. **Round numbers on screen are positions**, 1 to however many there are;
the stored index can have gaps after a round in the middle is removed.

**Test copy** (v2.6). While a session hasn't ended its organizer can make one,
because people were testing on the real event, and a test score moves real ratings.
It is Copy with players, with "Test:" before the title, the same date if that is
still ahead, not rated, and private when a super admin makes it. Its players do see
it on their Home, so the form says to delete it afterwards.

A session auto-closes **48 hours** after its start time, or after it was created
if that is later, so a night nobody ended doesn't linger in Upcoming. (Counting
from the start alone closed a night logged days afterwards the moment its page
opened.) It was 24, which was too tight: closing narrows
scoring to the organizer, so an early auto-close takes the pen out of the hands
of everyone who was actually on court. A Saturday that runs late now has until
Monday. The sweep runs lazily on page loads plus in the
weekly cron.

### Letting a latecomer in

Ten players, all the matchups built, and an eleventh walks in. Two separate
things block this, and the first is invisible — get both.

**The roster.** If the organizer's add shares the capacity rule with self-RSVP,
the eleventh player is filed on the waitlist, never reaches the draw, and the
button gives no sign that is what happened. The same shape of trap as counting
signups instead of attendees, one layer up. A person standing on the court is a
fact and the cap is a plan, so **an organizer's add is never waitlisted** and
raises `max_players` to fit. Self-RSVP still respects the limit — the difference
is that this path only runs when someone was deliberately picked by name. Use
`on conflict do update`, not `do nothing`: the organizer may be reaching for
somebody already waitlisted or marked out, and "add" should mean the same thing
whichever row exists.

**The schedule.** A separate, explicit "rebuild matchups" action, because
throwing away a draw people may already be standing on court for is not
something to do as a side effect of adding a player.

- A round is **settled** once any of its matches has a score *or a void* —
  voiding records something that happened, it is not an eraser. Settled rounds
  are never touched.
- Replace the unsettled rounds, **matches first** if your schema nulls the round
  reference on delete rather than cascading. For the two formats that plan the
  whole night, draw first and then swap old for new in one transaction under the
  session lock. A rebuild that is refused leaves the night as it was, and it is
  refused when one of those rounds was scored while the draw was being worked
  out (the lock score entry takes).
- **Nothing played yet** → discard everything and re-run the whole-session
  planner from a clean slate.
- **Some rounds played** → draw the rest on top of the history the played
  rounds created, so partners, games and rests carry across the join. The
  regular round robin (§4.1) and partner once, face twice (§4.9) solve the rest
  together; other formats go a round at a time.
- Refuse once a medal round exists: round-robin rounds cannot follow a final.

For fixed partners the pairs must also be editable **while the session is
live** — two latecomers who want to play together have to be paired after the
night began. Safe because played matches store their four players outright, so a
pairing change only affects rounds built from then on.

### Capacity — count who is *playing*, not who signed up

`attended` defaults to true, so before the night the two are the same set. They
diverge the moment an organizer marks a no-show, and at that point the place is
genuinely free.

```
occupied = count(signups where state='in' and attended=true)
joining player goes 'in' if occupied < max_players, else 'waitlist'
```

Use that one definition for self-RSVP, organizer adds, **and** waitlist
promotion, or they drift apart. Marking someone absent should also promote the
first person waiting.

Marking someone back in is **not** capped — if ten people are standing on the
court, refusing the tenth because the sheet said nine helps nobody, and the
round builder already rotates byes.

The insert must decide `in` vs `waitlist` **inside a single statement** so the
database resolves two people claiming the last place at once, rather than a
read-then-write that both requests win.

---

## 6. Permissions

Three roles: `player` < `admin` < `superadmin`. Multiple superadmins are supported;
each has the same permissions. The ordinary role picker only grants player/admin.

| Action | Who |
|---|---|
| Create a session | admin+ |
| Create a team vs team event (§4.10, §4.11), turn a session into one, or copy one | superadmin. A session keeps the format it has, whoever edits it |
| Edit / run / delete a session | its **organizer** (creator), or superadmin |
| Enter a score, session live | anyone who played in it, or any admin |
| Enter a score, session closed | the organizing admin, or superadmin — it's a record now |
| Void a match | **superadmin only** |
| Restore a voided match | **superadmin only** |
| Adjust another player's rating | admin, but only players and themselves |
| Adjust an admin's or the superadmin's rating | superadmin only |
| Reset a PIN | admin for players; superadmin for admins. Any 4–6 digits — a temporary PIN handed over in person (since 2026-11-07); it signs the player out everywhere and clears their failed attempts |
| See who is having trouble signing in | admin+ |
| Open or close sign-ups | superadmin (every admin sees the status) |
| Recompute, backup, delete account, private sessions | superadmin |

Being an admin is not permission to rewrite a peer's rating: that turns every
disagreement into an edit war with no referee.

**Enforce every one of these server-side.** Hiding a button is not a permission
check.

### Voiding is not scoring

They look alike and are different in kind. A wrong score is a correction anyone
on court can make; voiding says the game *did not happen* — it leaves four
people's records and moves everyone's rating. So it is the superadmin's alone,
checked in the action before it touches the database.

**A voided match stays visible.** The row was always kept, but filtering it out
of the query made it indistinguishable from a match that never existed — to the
four people who remember playing it most of all. It stays on the matchups list,
struck through, score intact, with a note saying it counts for nobody, and one
tap restores it. Void and restore should be the *same function called twice*;
splitting them is how the two ends up with different permissions.

Everything else still excludes it: standings, personal records, the "N matches
still have no score" warning, the sitting-out list, and the history the
matchmaker learns from all read `completed` only.

### Private sessions
Superadmin-only flag. The session appears in Upcoming and History **only** for
the superadmin and the people playing in it, and a direct link 404s for anyone
else — otherwise "hidden" would just mean "unlisted".

It can be changed under Edit until the session starts (v2.6). The Session tab says
that a session is private, and the play console shows "Casual" and "Private" over
the Start button, because starting locks both.

It hides the *event*, not its consequences: matches still rate, players still
see them in their own record, rankings still move. Anything wider would be a way
to play games that quietly counted.

---

## 7. Screens

Bottom tab bar: **Home**, a centre **+** (create), **Me**. Hidden when logged
out. A player tapping + is told an admin has to create sessions, rather than
being shown a button that refuses them.

| Route | Purpose |
|---|---|
| `/` | Home. Tabs: **Upcoming** / **History**. Yours first ("You're in"), then "Open to join". |
| `/s/[id]` | Session. Tabs: **Session** / **Standings** / **Matchups**. |
| `/s/[id]/play` | Play console — organizer only. |
| `/s/[id]/edit` | Edit details and roster, before start. |
| `/sessions` | My sessions. Upcoming, my past, other past. |
| `/sessions/new` | Create. |
| `/leaderboard` | Rankings. Tabs: **All** / **Boy** / **Girl**. |
| `/p/[username]` | My rating — the number, history chart, how it works. |
| `/p/[username]/record` | My record — match stats only, no rating. |
| `/me` | Profile, shortcuts, language, version. |
| `/admin` | Who can't sign in, backup, sign-ups, roster, recompute. |
| `/notes` | Release notes. |

### Layout notes worth keeping

- **Session card**: title, then icon-led rows — 🕐 when, 📍 where, 🏟 courts +
  format, 👥 N/M signed up. A diagonal ribbon in the corner reads "Finished" or
  "Playing".
- **Standings**: rank (medal for top three), avatar, name, W–L with the wins in
  the accent colour, point diff, rating change. Your own row is tinted.
- **Matchups** is the only place scores are entered. Rounds don't get played in
  the order generated — courts free up out of sequence — so there is no "your
  next match" to pin. You find the match you played and enter it.
- **Score entry**: your team always renders on top whichever side you're on. A
  fixed A/B order is how people put numbers in the wrong row. Steppers **and** a
  typeable box: eleven taps to record an 11 is absurd. Scores held as text, not
  numbers — coercing on every keystroke makes the box impossible to clear.
- **Your own name** in Matchups is the username in the accent colour (v2.3),
  never replaced by "You": a screenshot or a phone handed around should still
  say who it is. v1.8 tried "You (username)"; on a phone score card it pushed
  the partner's name off the row. On the score card each player has a line of
  their own (avatar + name), so a long name truncates alone.
- **Matchup filter**: tap two players' avatars to see only the games they share,
  split into "together" and "against". Intersection, not union — "when are we on
  court together" is the actual question.
- **Hide scored matches**, the checkbox under that filter, stays checked for the
  rest of the session once a player checks it (v2.5). Remember it per player and
  per session, on the device: the next session starts unchecked, and so does the
  next person to sign in on the same phone. Unchecking forgets it. A finished
  session always opens with every score showing, because the scores are what
  people open it for, and a list left open when the night ends goes back to
  showing them all. The web keeps it in a cookie
  (`pp_hide_scored_<session>_<player>`, seven days) so that the page arrives
  already filtered; a native app can use local storage. The player filter above
  it is not remembered.
- **Play console** order: who's here → fixed pairs or the two teams (if that
  format) → start → rounds. Destructive and near-destructive actions are **two-tap** (add a round,
  end session, delete session, drop a player).
- **My rating** carries the explanation of the method; **My record** carries no
  rating at all, deliberately.
- **Courts** on Create and Edit are picked, not typed (v2.5): first how many,
  offering only what the format can use, then one list per court with 1–10 and
  "Other…", which opens a box for a name or a higher number, up to 16 characters.
  Raising the number adds the next free courts from the list, lowering it drops
  the last ones.
  Choosing Mini MLP or Swiss raises it to four and keeps the courts already
  picked. Say so when a court is picked twice or when a list is typed into one
  name ("1, 2", "1-3号场", "1 to 3"). A typed "Court 12" or "12号场" is court 12.
  The line this replaced was split on the English comma only, so "1-3" or
  "1，2，3" counted as one court and the refusal that followed was about the
  number of players.
- **Showing a court**: "Court 3", with the word translated. A name that already
  has a word in it ("Center court", "中央场") stands alone.
- **A refused form keeps everything typed into it** (v2.5: Create, Edit, sign-up
  and sign-in). Only a PIN goes blank and is typed again. The web lost most of it
  whenever the server said no.
- **A shared link gives the time where the club plays** (`America/Chicago`), with
  daylight saving. A chat app reads the link's text and picture from the server,
  which doesn't know the reader's clock; until v2.6 it used its own, UTC, so
  every link was five or six hours late and evenings were often on the wrong day.
- **Player search** (v1.7) sits above the player picker on Create, on Edit's
  "Add players" and on the play console's "Add someone". Case-, accent- and full-width-insensitive match on any part of
  the name; names starting with the text come first, otherwise alphabetical.
  Picking a player clears the box for the next name. Enter picks the single
  match and never submits the form around it; Escape or ✕ clears. With 100+
  players an unfiltered grid was a long scroll to find one name.

### Everyone's screen has to keep up

A score entered on one phone must reach the others. The web app had this wrong
in a way worth naming, because the native version will meet it differently:
**your own edits looked fine, so nothing seemed broken** — the bug was only ever
visible to the person who *didn't* type the score.

Three separate things were needed, and all three matter:

1. **Invalidate everything a score touches**, not just the page you are on. A
   score moves standings, the leaderboard, both players' profiles and records,
   and the admin roster. Missing one leaves a screen that is confidently stale.
2. **Refresh on returning to the app** — on `visibilitychange` and `focus`.
   Courtside, a phone spends most of its life in a pocket; the moment it comes
   out is exactly when the screen is oldest.
3. **Poll while a session is live**, and only then. Every 20s, skipped entirely
   when the document is hidden, and guarded so a slow response can't stack up
   requests behind it.

Reconcile in place rather than remounting — a full reload courtside loses scroll
position and any half-entered score.

**The score boxes have to follow too** (v2.6). They start from the saved score and
then belong to the person typing, so when a score came in from another phone the
organizer's card still said 0–0. With a result behind it, 0–0 means "take this score
back", and the button said so: one tap from losing it. Now a new saved score
replaces what is in the boxes; a refresh without one leaves a half-typed score alone.

**Your own face comes first** in the strip of players over the match list (v2.6).

Send each player's photo once a page, not once a game. With 40 players the same few
photos were most of every refresh.

### Who can't sign in (2026-12-24)

The admin page opens with a card, hidden when empty, listing players who typed a
wrong PIN and haven't got in since: how many tries, when the last one was, and
whether they may still be signed in on another device. Tries from before the
account existed don't count: that is a newcomer who tried to log in first and
then signed up, and a reset would lock them out. "Reset PIN" opens the form in that
player's own row, so the confirmation stays put after they leave the card. A
right PIN or a reset clears a player's failed attempts, so whatever remains is
unresolved. Kept 30 days for real usernames and 7 for unknown ones, which are
never shown: a name nobody has may be a PIN typed in the wrong box.

### Refusals are shown, not swallowed (v2.0)

Every action explains its refusals; until v2.0 almost none of those sentences
reached the screen — a button that fired its action and forgot the promise did
nothing, and one that awaited it threw the page to the framework's blank error
screen. Every button now runs its action through one helper that shows the
message under the control, and an `error.tsx` boundary offers "Try again" and
Home. A native app should do the same: the server's message is the UI.

### Two-tap confirmation
Used instead of modal dialogs. First tap arms and relabels the button
("Tap again to delete X"), second acts, and it **disarms after acting** — else
the next stray tap is unguarded again.

---

## 8. Record and stats

Read from `matches`, **not** from rating events: rating events only exist for
rated sessions, so reading history from them silently drops every casual night.
If it was played and scored, it counts here.

Career totals = every scored game played here, rated or casual (v2.0; the
same figure on Me, My rating, Rankings and the record — only the rating
ignores casual nights). Shown: played, won, lost, win rate. The v1.x "record
from elsewhere" import was removed in v2.0; nothing counts that wasn't played
here.

**Fun facts**, each needing **at least 3 games together** so one lucky night
doesn't decide it: best partner (highest win rate with), owns the head-to-head
(who you beat most), has their number (who beats you most), most court time.

Also: biggest win, heaviest loss, longest winning streak, point differential, a
margin chart (tall bars comfortable, short ones went to the wire), and **what
each match did to your rating** — with casual games labelled as such rather than
showing a misleading 0.000.

---

## 9. Scoring rules

- Games to 11 by convention, but any whole numbers accepted.
- **No ties** — pickleball has none; reject equal scores.
- Both scores required; 0–0 is a fresh card, not a tie.
- **0–0 clears a score** (v1.7), for the session's organizer only (creator admin
  or super admin): the match returns to scheduled with scores, `enteredBy` and
  `editedAt` nulled, and an audit `match.clear` keeps the old score. Anyone else
  gets the no-ties error. Refused on a void (restore first) and, for Mini MLP,
  when a drawn later stage depends on the result. Rated sessions recompute.
- Max 99 per side (a guard against typos).
- Saving a score triggers a full rating recompute.
- Voiding keeps the row with `status = 'void'`; the recompute skips it.

---

## 10. Rankings

One list, sorted by rating descending. Tabs All / Boy / Girl — gender only
decides which table you appear in; "Not listed" keeps you out entirely.

Shows career played and win rate — every scored game here, rated or casual.

**Established ratings only** (v2.1). Until v2.0 every active player was listed
and a `?` after the number marked a provisional rating (reliability < 60%),
the compromise between one honest list and a second table that read like a
waiting room. Once typed reliability fades (§3.6) the `?` is a verdict — the
group has not seen enough of this player — and ranking such a number beside
ones people can lean on is the wrong comparison. So the table lists only
ratings at or above `RELIABILITY_PASS`, per tab. Two courtesies keep an
absence from being a mystery: a footnote (or, on an empty tab, the hint) says
how many players in that tab are still settling, and a card at the top tells
a provisional viewer their own reliability and that 60% is the bar. A self
re-seed with no reliability still drops a player off the table until they
have played here again; "Not listed" still keeps them out entirely.

**Earned here, decided when viewed, with a hold** (v2.3). Three problems with
the v2.1 rule showed up within a month: six of thirty listed players were there
only by a typed DUPR floor (two with no games here, the #1 from one back-logged
four-person session); regulars hovered just above 60% and fell off after a few
weeks without a rated night in their tier; and membership only changed when
the rating cache was rebuilt, so people vanished in batches when someone else
scored a game. The rule now:

1. **Earned reliability** decides listing: `min(partners, teams, volume)`, never
   the typed floor. The floor still seeds the rating and its K; it just doesn't
   list anyone.
2. **Evaluated at view time.** The recompute stores each player's three decayed
   evidence totals as of the timeline end (`player_stats.evidence_*`,
   `evidence_at`). Every term decays on the same 90-day half-life, so today's
   totals are those times `0.5^(days since evidence_at / 90)`, run through the
   same waypoints. No rebuild is needed for the table to age.
3. **Enter at 60%, hold until 50%** (`RANKINGS.ENTER` / `HOLD`). The replay
   tracks a `rank_hold` flag per player: earned reliability rises only at their
   own matches and falls only between them (or at a self re-seed with no
   reliability, which wipes the books), so checking just before and just after
   each of their events sees every crossing. After the timeline end it can only
   decay, so the page only has to check the 50% line.

Display only: ratings and rating events are untouched, and the production
replay was bit-identical (2,548 events, 132 players). On release day the list
went from 30 to 27: the six floor-only players left; three regulars between
50% and 60% (18birdies, Eunice, Jennifer) came back under the hold. The
"not ranked yet" card shows the viewer's earned reliability, floored so 59.9%
never reads as 60%. Help text now says what the data shows: about 3–4 rated
sessions (around 27 games) to reach 60%; game count, not partner variety, is
the binding term for almost everyone.

A viewer with 24 or more rated games here who isn't listed is told only where
they stand and what raises it. The card used to say they had "dropped off after
a break", which was untrue for those who had never been listed; the app does not
record whether someone ever was.

---

## 11. Localisation

Three languages: English, Simplified Chinese, Traditional Chinese. Traditional
is a genuine translation, not a character conversion (儲存/保存, 登入/登录,
設定/设置).

The choice is stored in **two** places: a cookie (what every render reads —
instant, and works before sign-in) and the account row (carries to a new
device). Resolution order: explicit choice → account → device language →
English. Never let a guess override an explicit choice.

Every user-facing string comes from a typed dictionary, including server-side
validation errors — a form that reverts to English on failure is exactly where
it hurts most. Sentences with values use `{braces}`, kept whole: Chinese word
order differs enough that concatenating fragments produces nonsense.

Player lists sort with a locale collator, numbers first, case-insensitive.
Byte order puts every capital before every lowercase, which files `Zeng` before
`fish` and makes a 40-name roster unscannable.

---

## 12. Gaps for the native version

Listed so nothing is assumed, not specified.

1. **Authentication.** Web uses username + 4–6 digit PIN with a group invite
   code, scrypt-hashed, rate-limited to 5 attempts per 15 minutes per name and,
   since v2.3, a group budget of 30 failures per 15 minutes or 60 per day
   counted over real usernames only. Each attempt is reserved (recorded as a
   failure) under an advisory lock before the PIN is checked, so a burst cannot
   all pass the count; a correct PIN clears the name's rows. When the budget is
   spent, sign-ins pause with one `auth.busy` audit row per window — except from
   a browser that has signed in as that player before (an HMAC-signed device
   cookie, ~400 days), so a deliberate flood cannot lock the regulars out.
   Signed-in actions (Change PIN) skip the group budget. Sign-ins
   slide (v2.3): a visit more than a day after the last renewal extends the
   token to a fresh 90 days, through a Server Action, since a Server Component
   cannot set cookies; only a valid token of an active player is extended.
   Players change their own PIN on Me with their current PIN (a wrong one
   counts as a failed sign-in); other devices are signed out. The login field
   says "Username", and a wrong PIN points to an organizer instead of a new
   account. Any 4–6
   digits are accepted — the "too easy to guess" rule was dropped on
   2026-11-07 because it kept defeating admin resets; the rate limit is the
   protection. An admin reset also clears the player's failed attempts,
   since a reset is how a locked-out, forgetful player gets back in.
   Native will use email or phone — replace wholesale. Keep `players.role` and the
   permission table.
2. **Admin as in-app purchase.** No equivalent here; admin is granted by the
   superadmin. Decide how that interacts with the role hierarchy — particularly
   whether a purchased admin can run sessions they didn't create (here: no).
3. **Invite codes** are gone: since 2026-11-28 the web app's sign-up is open
   at the owner's request (it used to need a group code from the admin page).
   Anyone with the link can register, join sessions and appear on Rankings;
   the group is kept tidy by admins, not by a gate. The first account still
   becomes the owner. The `settings` table's old `invite_code` row is unused.
   Two brakes since 2026-12-24: at most 40 new accounts in any 24 hours, and a
   superadmin switch on the admin page (`settings.signups_open`). The check, the
   account and its starting rating share one transaction under a lock, so a
   burst can't slip past the limit. When closed or full, the sign-up page says
   so instead of showing the form; existing players log in as usual.
4. **Push notifications** — none here. Obvious candidates: session posted, you
   were added, scores in, rating moved.
5. **Offline scoring.** The web app assumes connectivity. A native app courtside
   should probably queue scores. Note the recompute must then run server-side on
   sync, not on device.
6. **Backup.** Weekly cron writes a JSON export of players, matches, sessions,
   signups and rating seeds to a private GitHub repo. PIN hashes deliberately
   excluded. Whatever replaces it, keep the principle: matches and seeds are the
   only irreplaceable data, and they are small.
7. **Share links.** Open Graph tags plus a generated card image give a rich
   preview in group chats. Native equivalent is a share sheet with the same
   summary: when, where, spots left.

---

## 13. Things that were wrong, so you don't repeat them

Each of these was a real bug found in production.

1. **Multi-pass recompute drifts.** See §3.8.
2. **Self-declared reliability made unproven players immovable.** A player who
   had never played could be 88% reliable and therefore hard to correct — the
   least verified number was the hardest to fix. Only matches count as evidence;
   a declaration sets a floor, not a score.
3. **Greedy round generation can't keep a whole-schedule promise.** §4.1.
4. **Weighting variety above balance makes "balanced" a lie.** §4.2.
5. **Capacity counted signups, not attendees**, so a no-show held a seat and
   adding a walk-in silently waitlisted them — the button looked like it worked.
6. **`ALPHA` too low inverted the sign** for an underdog losing narrowly: we
   took rating away from a performance DUPR rewards.
7. **A linear K between two endpoints cannot fit DUPR** — it implies a negative
   K for established players. §3.4.
8. **Timezones.** Render dates identically on server and client for the first
   paint or hydration will leave the server's text in place forever. The web fix
   was to pin the pre-hydration pass to UTC and let the client correct it. Text
   that only the server renders, such as a link preview, never gets that
   correction, so its zone has to be fixed (v2.6, §7).
9. **A cap that binds on ordinary results stops being a guard** and becomes the
   answer, flattening the signal it was protecting.
10. **Tightening reliability silently changed how fast ratings move.** K is a
    function of reliability (§3.4), so slowing the reliability curve left
    everyone at a high K for far longer — a change to one thing that was really
    a change to two. When you retune either, measure the other. §15.
11. **Filtering a voided match out of the query deleted it in the eyes of the
    people who played it.** Keeping the row is not the same as keeping the
    record. §6.
12. **A refresh bug can be invisible to whoever is testing it**, because the
    person entering a score always sees their own result. Test with two
    sessions, not one.
13. **Enforcing a constraint at the wrong stage makes it fight everything
    else.** The gender rule looked like it had to be traded against partner
    rotation until it moved from the pairing step to the grouping step, where
    it costs nothing. Before assuming two goals conflict, check whether they are
    even being decided at the same moment. §4.4.
14. **The largest constant in a system belongs where the evidence is
    thickest, not thinnest.** A 1.25 multiplier on a new player's first five
    matches made K larger than anywhere else in the engine, on the least data.
    Every outlier in 160 matches lived inside it. §3.4.
15. **A scale minimum is not a plausible value.** Letting an unsettled rating
    reach the floor put a first-time player 0.06 off the bottom of the whole
    scale after one evening. §3.5.
16. **A capacity rule that is right for a player is wrong for the organizer.**
    Sharing it silently waitlisted the walk-in standing on the court. §5.
17. **Removing a constraint can make the *inputs* worse.** Correctly refusing
    to pair the only two women meant their weakness was spread across fourteen
    of twenty matches instead of concentrated in a few, which is why the first
    gender-balanced night was also the most one-sided. Check what a rule does
    to the distribution, not just to the rule. §4.4.
18. **A form that copies a saved value has to follow it.** The copy in the score
    boxes outlived the value, and an old 0–0 turned into "clear this score". §7.

---

## 14. Test coverage worth porting

261 tests. The ones that earn their keep:

- **17 DUPR forecast readings** as a regression fixture (§3.7). If a retune
  breaks the signs, this fails.
- **Perfect round robin** — 36 partnerships from 9 players, verified across 40
  seeds so a real session isn't a coin flip.
- **Fixed-partner scheduling** — even court time, no pair twice in a round,
  fresh matchups spent before repeats.
- **Balanced mode** — mean team gap under 0.05 across a whole session.
- **Dated tuning** — an old match replays to a hardcoded constant, not to
  whatever the engine does today.
- **Gender balance** — zero violations across eight roster shapes, *and* that
  partner coverage is unchanged versus a gender-blind draw, *and* that the
  impossible case (10M/2F over a full round robin) returns exactly its floor of
  1 rather than throwing or giving up.
- **Medal bracket** — 1 v 4 and 2 v 3 from the table; gold provably the two
  semi-final *winners* and bronze the two *losers*; an upset carried through
  rather than the seeding being replayed; and a dead tie ordered the same way
  twice, so two organizers cannot get two brackets.
- **Dated tuning, both directions** — that the first-matches boost is gone
  under the current tuning *and* still applies under the previous one, so an
  old match keeps what it was played under.
- **The provisional floor is a floor** — it catches a fall, and never lifts
  somebody who was already below it.
- **Full-history replay** — every stored rating reproduces bit-identically
  after any engine change. This is the one that catches real mistakes; run it
  against production data, not a fixture.
- **Permission matrix** — every row of §6.

---

## 15. Audit findings — two fixed, two open

An audit of the rating engine against real play (now 160 matches, 592 rating
events, 65 rated players) turned up four things. **Two have since been fixed and
two are open on purpose.** Recorded so you inherit the reasoning rather than the
surprise, and so you don't "fix" an open one and silently diverge from a rating
the group has already accepted.

Anything you do change here goes in as a **new epoch** (§3.9), never as an edit.

### Fixed in v1.4

**1. The first five matches ran hotter than any evidence supported.**
`CAL_MULT 1.25 × K_BASE 0.98` gave **K = 1.23** — the largest number in the
system, where the evidence is thinnest. Events inside that window averaged a
0.229 move against 0.080 everywhere else, and every outlier lived there. It
finally produced **+1.269 in one evening** (2.50 → 3.77 in eight games), half
again as large as anything the system had ever done. `CAL_MULT` is now 1.0. Do
not put it back; see §3.4.

**2. A provisional rating could be driven to the bottom of the scale.**
A player's *first ever* session left them at **2.063** against a `MIN` of 2.000,
on eight games of evidence. `PROVISIONAL_FLOOR = 2.5` now catches that; see
§3.5. Replaying the same night under the new tuning puts them at 2.500 instead.

### Answered later, in v2.0

**3. An admin rating correction can also grant 100% reliability, permanently.**
One form does two very different things: correcting someone's number, and
declaring them fully settled. Three players were re-seeded to 100% this way.
Because `declaredFloor` never decayed, their K dropped to ~0.157 and results could
barely move them again; in one case a re-seed also superseded eight matches of
contrary evidence. Consider separating the two fields, or capping an
admin-granted floor below 100% so results always retain some pull.

**4. A declared reliability can never be earned back down.** It is a free-text
field at signup, unverified, and `max(declaredFloor, …)` made it permanent.
Nine players sat at 100%. Even DUPR decays reliability when you stop playing.

**v2.0 (2026-10-23) answered 3 and 4 the same way:** the declared floor fades
with a 90-day half-life from the day it was typed (§3.6), so a typed 100% is
worth 50% after three months and about 6% after a year unless play here holds
the number up. Admin corrections keep the full range; a self re-seed may carry
DUPR's reliability, capped at 60%. Matches before the epoch replay unchanged.

### The one that was never a bug

**`regular` sets `balance: 0` deliberately.** Across real sessions it produces a
mean team gap of **0.27–0.46** and a worst of **1.44**, against **0.06–0.13**
for fixed partners. That is the direct cause of the largest rating swings — the
engine reacting faithfully to genuinely lopsided input. If ratings look
volatile, this is why, and the answer is the organizer choosing a format that
balances, not a change to the engine. The gender format *did* get a balance term
in v1.4 (§4.4) because its structure made the problem materially worse; the
plain round robin keeps its rating-blind draw.

Two further observations, no action wanted:

- **About 1 result in 10 moves against the scoreline** (5% won-but-lost-rating,
  5% lost-but-gained). This is *correct* — DUPR's own forecast has an underdog
  gaining +0.119 for a 9–11 loss — and follows directly from `ALPHA = 1`. It is
  also the single biggest credibility risk with players, so explain it in the
  UI rather than tuning it away.
- **Reliability reads lower across an epoch boundary** for the same player, when
  old matches replay under old constants. Cosmetic, and the unavoidable price of
  never moving a result someone has already seen.


## 16. Updates through v1.7 (2026-09-26)

Use PORT-v1.7.md as the native implementation checklist. This section supersedes
older descriptions of initial-only pairing, soft gender penalties or D_POINTS.

### v1.5: custom rounds and fixed-team results

Ordinary live sessions offer **Add another round (random)** and **Add another
round (custom)**, even before existing rounds finish. A custom court has exactly
four distinct attending players; nobody may appear twice in the same round.
Work out the slots on screen from who is here now, every time: until v2.6 the
web counted the courts once, when the page opened, and a court that a late
arrival made possible had no slots, so the round was refused.
The fixed-partner medal workflow remains separate: auto 1v4 / 2v3 semifinals,
winners for gold and losers for bronze; custom bracket selection at both stages.
Custom medal teams must be actual fixed pairs. Fixed standings show both partners
on each team, both receive its medal, and the standings page includes the bracket.
Do not relabel a surviving bronze game as gold when another game is voided.
The initial fixed draw uses complete team round-robin cycles; 8 teams / 4 courts /
7 rounds means 28 unique team matchups, with no opponent repeats.

### v1.6: record insights, calibration and repeat sessions

The record page adds How you play: stronger/even/weaker opposition, recent form,
format splits, close games. Use pre-game average ratings but the current
expectation curve for these *display-only* comparisons. EVEN_BAND=0.15,
MIN_GROUP=5, FORM_MIN=12, FORM_RECENT=10, CLOSE_MARGIN=2, MIN_CLOSE=4,
ABOUT=0.03. Casual games count in ordinary totals but not rating expectations.
Implementation: src/lib/profile/insights.ts and its tests.

Current expected point-share spread D_POINTS=2.05 (previously 1.33). The web
app adopted it at 2026-09-21T12:00Z. K, caps, reliability rules were unchanged.
Do not rewrite past native results: use the native app's own adoption boundary.
New registration requires an explicit starting-level choice.

Copy a finished session prepopulates title, location, courts, capacity, format,
notes and rated setting; move date to the next occurrence of that weekday/time.
Do not copy players or matches. Only permitted actors copy private visibility.
Nothing is created until the organizer reviews the form and submits.

v1.7 adds a second button, **Copy with players**. It also preselects everyone
signed up — confirmed by join time, then the waitlist in queue order; absent
players included, opted-out excluded, deactivated accounts dropped. Past
capacity they queue in that order. Mini MLP teams (with lineups spelled out,
legacy fallbacks resolved) are copied only if the format and team count are
unchanged and every member is among the confirmed players — all or nothing.
Fixed pairs are copied pair by pair when both are confirmed. Create re-reads
teams and pairs from the source under the same visibility rule rather than
trusting the form, and writes session, signups, teams and pairs in one
transaction. The form states whether teams/pairs will carry over.

### v1.7: Mini MLP

Choose 4, 5 or 6 squads, each exactly four distinct players, on 4–6 named
courts (v1.8). Capacity stores the choice as 16, 20 or 24 players. Select the team count
when creating or editing an unstarted session. Any gender combination is valid:
all men, all women, 3+1, 1+3, 2+2, or profiles with unspecified gender. Gender
must not filter the picker or reject a team on the server.

Each squad explicitly defines FOUR lineups: women's doubles, men's doubles,
mixed doubles 1 and mixed doubles 2. "Fixed" means the same pair for that game
type throughout the session, including semifinals and final; it does not mean
one partner per player across different game types. These are category labels,
not gender restrictions: all-men/all-women/asymmetric teams remain valid.

Setup selects mixed pairs (which establish the four-member roster), then two
opening pairs from that roster. Each player's name carries their profile gender
— "name (F)" / "name (M)", nothing for unspecified — so the organizer can see
who they are pairing. Information only: it never filters or validates.
Women+men are one partition of four; mixed1+mixed2 are another. A two-court
encounter uses each member once per wave; a single-court encounter plays the
four games sequentially over four waves. Reject
missing, duplicate, outsider or other-squad players. Each player plays twice
per encounter. The app decides opposing squads. By default, matching mixed-pair
numbers face each other; v1.8 also offers random mixed opponents (see below).
All four saved lineups lock when the draw is generated and persist to playoffs.

**v1.8 optional random mixed opponents (October 4):** in team/lineup setup,
offer Same pair number (default) or Random for each team matchup. Aligned means
A mixed 1 vs B mixed 1 and A mixed 2 vs B mixed 2. Random chooses aligned or
crossed with equal probability independently per encounter; crossed means A1
vs B2 and A2 vs B1. One coin flip controls both mixed games. Partners, opening
women/men pairs, opposing squads, game counts, courts and wave order stay fixed.
Apply the same session preference to semifinals and gold/bronze, with a fresh
choice for each newly created encounter. Random can legitimately choose aligned
for several or all encounters; it does not guarantee equal numbers of each.

Web migration 0017 adds sessions.mlp_random_mixed and mlp_ties.mixed_crossed,
both non-null booleans defaulting false. Save the preference alongside teams
under the organizer/session lock; reject changes once rounds exist. Choose and
persist the encounter flag and actual match player IDs inside the schedule
transaction. Never reroll on page load, score edit or refresh. The mlp_game kind
identifies team A's mixed slot; for crossed games team B uses the opposite slot.
Matchup labels show 1 vs 2 / 2 vs 1 for crossed games. Existing sessions and
matches retain their original assignments. Copy (with or without players) keeps
the preference. Back to setup keeps it and allows changing it before a new draw;
existing scored-session protections still apply. The independent iOS app should
implement the behavior using its own migrations and storage.

Web compatibility: mixed pairs remain m1+w1 and m2+w2. Migration 0015 adds
nullable women1/women2/men1/men2 references for the explicit opening pairs.
New setups must save all four fields. Older null rows fall back to w1+w2 and
m1+m2 for display and playoff generation, preserving their established draw.
Do not infer opening pairs from mixed-pair selector positions or profile gender.

One-time legacy correction: organizer/superadmin may explicitly review opening
pairs only on an entirely untouched old draw, including a closed test session.
Reject if any score, completed/void status, enteredBy, editedAt, rating event,
playoff or tiebreak exists, or opening pairs have already been explicitly saved.
Keep squad members, names and mixed pairs identical. Under the session lock,
atomically update opening players in existing matches plus team lineup fields;
preserve match IDs, rounds, courts, opponents, timestamps and session status.
Record an audit event. Never automatically rewrite existing draws or reopen a
session. Scored sessions keep their original lineups. Native implementations
need their own compatibility/correction policy, not our production data.

With four courts, at most two disjoint encounters run together; each uses two
courts for two waves. Complete verified zero-indexed four-court schedules:

```
4 teams: [(0,3),(1,2)], [(0,2),(3,1)], [(0,1),(2,3)]
5 teams: [(1,4),(2,3)], [(0,4),(1,2)], [(0,3),(4,2)],
         [(0,2),(3,1)], [(0,1),(3,4)]
6 teams: [(0,1),(2,3)], [(0,4),(1,5)], [(2,4),(3,5)], [(0,2),(1,3)],
         [(0,5),(1,4)], [(2,5),(3,4)], [(0,3),(1,2)], [(4,5)]
```

Rest balancing (v1.7, 2026-09-28). Each six-team squad plays five of the eight
blocks. The order above spreads the three rests so no squad plays more than two
blocks (four games) in a row or waits more than one; two in a row is the floor.
The original order sent one squad through four straight blocks. Five teams are
already at their floor: one bye per block forces the first-block bye team to
play the next four. Four teams play every block. Found by exhaustive search.
The table applies to new draws only. A draw is stored (encounters, blocks,
rounds, courts) when generated and never regenerated, so earlier draws —
including the original six-team order — keep working unchanged.

| Teams | Players | RR encounters | RR games | RR waves | Games/player in RR | Games including playoffs |
| --- | --- | --- | --- | --- | --- | --- |
| 4 | 16 | 6 | 24 | 6 | 6 | 40 |
| 5 | 20 | 10 | 40 | 10 | 8 | 56 |
| 6 | 24 | 15 | 60 | 16 | 10 | 76 |

**v1.8 court extension:** the table above describes four courts. Six teams on
five courts use 12 RR waves; on six courts they use 10. Four/five teams keep
their existing 6/10-wave schedule and use the first four courts even when more
are booked, so a squad never faces two opponents simultaneously. Every court
number is a one-based index into the organizer's courtNames, not a venue label.

Five-court construction (zero-based team slots): three blocks of four waves.
In block 1, teams 0–1 play women, men, mixed1, mixed2 sequentially on court 5;
teams 2–4 and 3–5 use courts 1–4 in waves 1–2, then 2–5 and 3–4 in waves 3–4.
Block 2: sequential 2–3; parallel 0–4/1–5 then 0–5/1–4.
Block 3: sequential 4–5; parallel 0–2/1–3 then 0–3/1–2.
All 15 unique encounters appear once, all five courts are used in every wave,
each squad has one single-court encounter, each player plays ten games and
rests two waves. Opening games precede mixed games; partners never change.
The UI explains the fifth court's sequential games and tells players to follow
the round list. Blocks can span four waves; do not infer rounds from block * 2.

Six-court blocks, each two waves: 0–5/1–4/2–3; 0–4/5–3/1–2;
0–3/4–2/5–1; 0–2/3–1/4–5; 0–1/2–5/3–4. Each squad plays every block.
See src/lib/mlp/schedule.ts and schedule.test.ts for the pure plan and invariants.
Create, edit, and both copy flows preserve five/six courts; other formats retain
their four-court maximum. Court changes are allowed only before starting, or
after Back to setup removes a wholly unscored draw. Existing draws are untouched.
No database migration or personal rating changes accompany this extension.

Five teams have one bye each over five encounter blocks; no team or player
is double-booked. After every unique round-robin encounter resolves, seed top
four 1v4 and 2v3. Once both semifinals resolve, the winners play for gold and
the losers for bronze in ONE block: gold on courts 1–2, bronze on courts 3–4,
the same two waves. Bronze therefore adds no time — it uses the two courts that
would otherwise sit idle during the final. Both are stage `final`; creation
order (encounter index) says which is which: first gold, second bronze. A final
drawn before bronze existed has one encounter and reads as gold alone. Podium:
gold winner 1st, gold loser 2nd, bronze winner 3rd, each shown only once its own
match resolves. Undoing an unplayed final removes gold and bronze together.
With four teams, all qualify and the round robin determines seeding. The four
playoff encounters add 16 games and four court waves. No generated DreamBreaker game. No
promised duration; score format is organizer-dependent.

Encounter winner: most games won; at 2–2, greater sum of points. Since the
October 3 v1.8 amendment, equal sums automatically resolve a round-robin
encounter as a draw unless the organizer has recorded a tiebreak winner.
Playoff exact ties still require an organizer-recorded winner. All four games
must have valid, non-tied integer scores (0–99), one of each category. A void
leaves an encounter unresolved until restored. Standings show W–L–D and Pts:
win 2, draw 1, loss 0. A resolved draw adds a played encounter and draw to both
teams. Order by standings points, game difference, point difference, points
scored, then setup slot. Explain this and the automatic-draw rule on standings.
Playoffs never change the round-robin seeding table. Team cards allow expanding
all four saved lineups; aggregate cards and the bracket show team results.

Keep each underlying game in the player's normal record and rating history;
there is no second rating event for an encounter win. Reuse score permissions:
live participants/admins can score; closed sessions require organizer/superadmin.
Clear an organizer tie decision and its note after any score change. Once a downstream
stage exists, protect its source results. Removing the last completely unplayed
stage allows correction and regeneration; stages with scores/voids stay intact.

### v1.8 amendment: automatic draws, overrides and unscored filter

Manage matches & players exposes a result selector on exact tied encounters:
either squad as winner, or Draw (round robin only). It starts on the automatic
draw without requiring a save. Organizer/superadmin may record a winner after
an off-app DreamBreaker, retain/revert to a draw, and save an optional plain-text
note of up to 500 characters. Confirm saving; display the saved note on both
the public aggregate result card and management card, preserving line breaks.
Persist nullable `decision_note` on `mlp_ties` (migration 0016); use the existing
nullable `tiebreak_winner` for overrides. Do not store a redundant draw flag.
Null winner + a valid exact RR tie means draw; for playoffs it means unresolved.
Existing sessions work without backfilling any rows. Do not automatically close.

The decision action verifies resource ownership, exact 2–2/equal-points scores,
note length, winner membership and stage under the session transaction lock.
Only the organizer or superadmin can change these decisions, including after
closure. Once playoffs depend on the result, changing its outcome is blocked;
note-only edits remain allowed. Clearing a score, voiding/restoring a game or
editing a score invalidates the override and note together. Audit each decision.
Draws count as resolved for RR playoff readiness; semifinals/finals require wins.
Neither a team draw nor DreamBreaker override changes individual game scores or
adds a personal-rating event. The independent iOS app uses its own data/migrations.

Matchups in every format adds an unchecked-by-default Hide scored matches
checkbox below the player filter (remembered since v2.5, see §7). Checked: hide
completed and voided cards, remove empty round sections, retain original round
numbering/order. Intersect with ALL selected players. Unchecked restores the full list subject to player
selection. Keep the filter state during in-place score refreshes; newly saved
games disappear and cleared scores reappear. Provide a useful empty-state hint.

Test automatic draws on existing data, all teams' played = W+L+D, 2/1/0 seeding,
override/revert/note edits, authorization, malformed notes, incomplete/void
games, score clearing, playoff draw rejection and downstream result locks;
test filter combinations and switching back to the complete schedule.

### v1.7: integrity and recovery

Fixed pairs are now structural in incremental/rebuilt draws; edit live pairs
atomically and symmetrically before medal play. Existing stored matches retain
original players. Gender generation rejects MM-versus-FF outright; fallback
sacrifices partner coverage when needed. No past sessions are regenerated.

Discard only the last unplayed round in the caller's authorized session; a void
also protects it. Ordinary score entry never restores a void. Private sessions
publish generic preview metadata and images, even to authenticated link crawlers.

Rating caches publish together in one transaction with a global advisory lock
acquired before reading history; concurrent replays queue. A failed rebuild
leaves both previous caches available. No v1.7 rating retuning.

Backup schema 2 includes sanitized full player profiles, rating seeds, sessions,
signups, rounds/stages, MLP squads/encounters and matches in one consistent
snapshot. It omits PIN hashes, auth tokens, settings/invite secrets, login attempts
and audit details. Restore players with fresh PINs, then seeds/sessions/signups,
rounds/teams/encounters/matches in dependency order; recompute derived caches.
Reissue invite/auth settings separately. Existing web auth remains unchanged.

The web runtime is now Next.js 16.3.6 to include official security fixes; the
native app does not need to copy this dependency. Shared agent instructions are
in AGENTS.md, PROJECT.md and WORKLOG.md. They are part of the handoff workflow.
