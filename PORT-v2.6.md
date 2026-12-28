# Xupr v2.6 — independent iOS app handoff

Read PORT.md §4.10, and §2 for the two new columns. One migration (0022,
additive). No rating or permission changes.

## Team vs team

- A new format for special events, between Fixed partners and Swiss in the list.
  Two named teams; partners rotate inside each; every game is one team against
  the other.
- Create asks for the two names and which team each player is on. The play screen
  gives late arrivals a team, and won't draw until everyone here has one.
- Eight a side on four courts: seven rounds, seven games each, every teammate
  once and all eight opponents. Copy the stored table and its test.
- Standings opens with the score by team: most wins, then most points, then a
  tie. Matchups shows the team's name over each pair.
- `sessions.team_names`, `signups.side`, enum value `versus`. In its matches a1
  and a2 are always team 1.

## A shared link's time

- The text and picture a chat app shows use the club's time zone, not the
  server's. PORT.md §7.

Release notes: v2.6 in English, Simplified Chinese and Traditional Chinese.
