# Xupr v2.4 — independent iOS app handoff

Read PORT.md §4.9 (new) and the format list in §4. One new format; no rating,
permission or data changes beyond one additive enum value.

- **Partner once, face twice** (enum `opponent`, migration 0021). Partner with
  everyone once and never face the same player more than twice, whoever is
  playing. Every pair faces each other exactly twice when the player count is 4,
  5, 8, 9, 12, 13, 16 or 17 and the design fits 20 rounds. The designs are two
  fixed tables of base rounds (opponent.ts).
- Contributed by Alec (GitHub liangbosdu, user 18birdies) as pull request #1;
  the release notes thank him.

## Added to v2.4 on 2026-12-24

No migration, no rating change; the version stays 2.4.

- Regular round robin ignores ratings again (§4.1).
- A session closes itself 48 hours after it started or was created, whichever is
  later; rounds are numbered by position (§5).
- Sign-ups: 40 a day at most, and a superadmin switch (§12.3).
- Admin page lists players who can't sign in (§7, §6).
- Updating your DUPR with reliability blank or 0 asks first (§3.10).
- Rankings no longer says "dropped off" to someone who was never listed (§10).
- The admin list and Rankings are no longer cut off at 200 and 300 players.

## Changed in v2.4 on 2026-12-26

Both formats now do what their names say, by the owner's definition. No
migration; the version stays 2.4.

- **Regular round robin** (§4.1): partner with everyone once is the only rule.
  Opponents are random. The men/women rule of v2.3 and the even spread of
  opponents are gone from it; gender balanced keeps the rule.
- **Partner once, face twice** (§4.9): the same on mixed nights. The choice
  offered there from 12-24 is gone, and so is drawing them like the regular
  round robin. A second table covers the player counts without an exact design
  (6, 7, 10, 11, 14, 15, 18, 19, 22, 23), and a shorter night is cut from the
  design when the search can't keep both limits, so on a new night nobody meets
  a third time unless it is too long for that.
- Both draw the rest of a night together, on top of the rounds played (§4.1,
  §4.9), instead of a round at a time. A rebuild of the second one keeps the
  rounds it has, with newcomers in the seats of whoever left; only when the
  group has grown or shrunk can a few pairs meet a third time.
- The round count box follows who is here. One line says when the rounds asked
  for are more than the format can keep its promise for, on a new night, an
  added round and a rebuild. A rebuild starts at the number of rounds it
  replaces, in every format (§4.6).
- A refused rebuild leaves the night with the rounds it had (§5).

Release notes: v2.4 in English, Simplified Chinese and Traditional Chinese.
