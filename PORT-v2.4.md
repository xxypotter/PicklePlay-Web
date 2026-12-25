# Xupr v2.4 — independent iOS app handoff

Read PORT.md §4.9 (new) and the format list in §4. One new format; no rating,
permission or data changes beyond one additive enum value.

- **Partner once, face twice** (enum `opponent`, migration 0021). On a roster
  where two men can't face two women (fewer than two stated men or fewer than
  two stated women), every pair partners exactly once and faces each other
  exactly twice whenever the player count is 4, 5, 8, 9, 12, 13, 16 or 17 and
  the design fits 20 rounds; otherwise the most even draw an annealing search
  finds. The designs are a fixed table of base rounds (opponent.ts).
- **Mixed rosters** (2+ stated men and 2+ stated women) draw exactly like the
  regular round robin, gender rule included. Since 2026-12-24 the organizer can
  pick the exact design instead and is told how many of its games will put two
  men against two women (§4.9).
- Rounds added later and rebuilds after scored rounds use the regular round
  robin's generator.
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

Release notes: v2.4 in English, Simplified Chinese and Traditional Chinese.
