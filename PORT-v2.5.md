# Xupr v2.5 — independent iOS app handoff

Read PORT.md §7, "Hide scored matches". One change to one screen; no migration,
no rating, permission or data changes.

- Matchups: once a player checks **Hide scored matches**, it stays checked for
  that player for the rest of that session, whatever they open in between and
  after the app restarts. Unchecking it sticks the same way.
- It belongs to one player in one session. The next session starts unchecked,
  and so does another player who signs in on the same phone.
- A finished session ignores it and opens with every score showing.
- Keep it on the device. It is not part of the shared session data and other
  players never see it.

Release note: v2.5 in English, Simplified Chinese and Traditional Chinese.
