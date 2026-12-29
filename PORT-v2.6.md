# Xupr v2.6 — independent iOS app handoff

Read PORT.md §4.10 and §4.11, and §2 for the new columns. Two migrations (0022 and
0023, both additive). No changes to ratings; a super admin can now change "private"
under Edit until a session starts.

## Team vs team

- A new format for special events, between Fixed partners and Swiss in the list.
  Two named teams; partners rotate inside each; every game is one team against
  the other.
- Only super admins are offered this format and the one with fixed pairs below, and
  only they can copy such an event. The server refuses anybody else. PORT.md §6.
- Create asks for the two names and which team each player is on. The play screen
  gives late arrivals a team, and won't draw until everyone here has one.
- Eight a side on four courts: seven rounds, seven games each, every teammate
  once and all eight opponents. Copy the stored table and its test.
- Standings opens with the score by team: most wins, then most points, then a
  tie. Matchups shows the team's name over each pair.
- `sessions.team_names`, `signups.side`, enum value `versus`. In its matches a1
  and a2 are always team 1.

## Team vs team with fixed pairs

- The same event when partners are fixed: 1–8 pairs a team in Group A and, if
  wanted, in Group B. Every pair meets each pair in the other team's same group
  once. PORT.md §4.11.
- The timetable follows from the number of pairs and courts alone and never
  changes. Copy the stored one for 4 + 6 pairs on five courts, and its tests.
- Games follow the pairs by themselves: a late pair's games appear in their places,
  a substitute takes over what is left, and nobody else's game moves.
- `sessions.group_pairs`, `signups.group_no` and `seat_no` with a unique index,
  `matches.pair_game`, enum value `versus_pairs`.

## For every format

- The score boxes follow a score saved on another phone. Before, an organizer's
  card could offer to clear a result that had just come in. PORT.md §7.
- "Test copy" on a session that hasn't ended. PORT.md §5.
- Your own face comes first in the strip over the match list. PORT.md §7.
- Each round of a draw gets a slightly later `played_at`, so ratings always replay
  in the order of the rounds. PORT.md §2.

## A shared link's time

- The text and picture a chat app shows use the club's time zone, not the
  server's. PORT.md §7.

Release notes: v2.6 in English, Simplified Chinese and Traditional Chinese.
