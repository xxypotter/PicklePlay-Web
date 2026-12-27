# Xupr v2.5 — independent iOS app handoff

Read PORT.md §7, "Hide scored matches", "Courts" and "Showing a court". Two
changes; no migration, no rating, permission or data changes.

## Hide scored matches

- Matchups: once a player checks **Hide scored matches**, it stays checked for
  that player for the rest of that session, whatever they open in between and
  after the app restarts. Unchecking it sticks the same way.
- It belongs to one player in one session. The next session starts unchecked,
  and so does another player who signs in on the same phone.
- A finished session ignores it and opens with every score showing.
- Keep it on the device. It is not part of the shared session data and other
  players never see it.

## Courts are picked from lists

- Create and Edit ask how many courts, then which: one list per court with 1–20
  and "Other name…" for a court that isn't a number.
- What is stored has not changed: an array of names, one per court, in order.
- A refusal leaves the form as it was.

Release notes: v2.5 in English, Simplified Chinese and Traditional Chinese.
