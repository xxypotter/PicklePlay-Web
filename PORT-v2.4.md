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
  regular round robin, gender rule included, and the play screen says so. The
  exact design would force some two-men-against-two-women games.
- Rounds added later and rebuilds after scored rounds use the regular round
  robin's generator.
- Contributed by Alec (GitHub liangbosdu, user 18birdies) as pull request #1;
  the release notes thank him.

Release notes: v2.4 in English, Simplified Chinese and Traditional Chinese.
