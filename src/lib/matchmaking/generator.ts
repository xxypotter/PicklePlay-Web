/**
 * Round generator — SPEC.md §6.
 *
 * Pure and dependency-free like the rating engine: it takes the players present
 * and what has already happened this session, and returns the next round. No
 * database, no clock, no randomness it doesn't own — which is what makes the
 * tests exact.
 *
 * Tuned for 8–16 players on 2–3 courts. At that size 8–12 players fill every
 * court, so partner repeats become unavoidable within a long session (with 8
 * players on 2 courts there are only 3 distinct ways to split the group, so by
 * round 4 *someone* must repeat). The generator therefore prefers repeating a
 * partner over repeating an opponent — playing the same four people against
 * each other all night is what actually feels stale.
 */
import { matchViolates, type Gender } from "./gender";

export interface GenPlayer {
  id: string;
  rating: number;
  /**
   * Absent means unspecified. Gender balanced has a rule about it. "Partner once,
   * face twice" only uses it to choose between seatings that are equally good.
   */
  gender?: Gender;
  /** Team vs team only: which of the two teams. */
  side?: Side | null;
}

export type Side = 1 | 2;

export interface Court {
  courtNo: number;
  teamA: [string, string];
  teamB: [string, string];
}

export interface Round {
  courts: Court[];
  sittingOut: string[];
}

/** What has already happened this session. All keyed by player id. */
export interface SessionHistory {
  /** Sorted-pair key -> times these two have partnered. */
  partnerCounts: Record<string, number>;
  /** Sorted-pair key -> times these two have opposed each other. */
  opponentCounts: Record<string, number>;
  gamesPlayed: Record<string, number>;
  sitOuts: Record<string, number>;
}

export interface Weights {
  balance: number;
  partner: number;
  opponent: number;
  spread: number;
  /** Two men against two women. Any non-zero value makes it a hard rule (see roundCost). */
  gender: number;
}

export type Format =
  | "regular"
  | "balanced"
  | "fixed"
  | "social"
  | "gender"
  | "custom"
  | "manual";

/**
 * Every format is the same search with different weights, rather than separate
 * code paths that could disagree about sit-outs or court structure.
 *
 * `regular` — partner with everyone once, and nothing else: no opponent, rating
 *   or gender term, so whatever the partner term leaves open stays as shuffled.
 *   ./regular.ts solves whole nights and only comes here for a round that can't
 *   be filled without repeating a partner.
 * `balanced` — even teams by rating; the everyday default.
 * `fixed` — a *negative* partner weight makes repeating a partner desirable,
 *   which expresses fixed-partner play through the same machinery.
 * `gender` — rotate partners, then opponents, with one rule on top: never two
 *   men against two women. Priced at 1000 so it beats twenty repeated
 *   partnerships, which is what "top priority" has to mean for a search that
 *   trades things off.
 *   Balance sits third, below partner rotation: at 20 a repeated partnership
 *   still outranks a quarter-point of rating gap, so the format keeps its
 *   promise to rotate partners and merely stops picking the lopsided courts
 *   from among the draws that keep it.
 * `spread` keeps a 4.5 and a 2.5 off the same court where possible — balanced
 *   on paper but miserable to play.
 */
export const WEIGHTS: Record<Exclude<Format, "manual" | "custom">, Weights> = {
  regular: { balance: 0, partner: 50, opponent: 0, spread: 0, gender: 0 },
  gender: { balance: 20, partner: 50, opponent: 3, spread: 0, gender: 1000 },
  /*
   * Balance has to be worth far more than variety, or it quietly loses.
   *
   * At the old weight of 10 a repeated partnership cost 6 while a rating gap
   * of 0.1 cost only 1, so the search happily gave away half a rating point to
   * avoid pairing two people twice — and "balanced" produced a mean team gap
   * of 0.12 where 0.001 was available. At 100 a repeat is worth 0.06 of gap,
   * which puts the two in the right order: even teams first, variety as the
   * tie-breaker. Measured over 8, 12 and 20 players the mean gap falls to
   * 0.045, 0.022 and 0.011.
   */
  balanced: { balance: 100, partner: 6, opponent: 2, spread: 4, gender: 0 },
  fixed: { balance: 100, partner: -8, opponent: 2, spread: 4, gender: 0 },
  social: { balance: 0, partner: 6, opponent: 2, spread: 0, gender: 0 },
};

/** Below this many players, partner repeats are forced, so relax that penalty. */
const SMALL_GROUP = 12;
const SMALL_GROUP_PARTNER_WEIGHT = 3;

export const emptyHistory = (): SessionHistory => ({
  partnerCounts: {},
  opponentCounts: {},
  gamesPlayed: {},
  sitOuts: {},
});

export const pairKey = (a: string, b: string): string => (a < b ? `${a}|${b}` : `${b}|${a}`);

export interface GenerateOptions {
  format?: Format;
  /** Court 1 gets the strongest four, court 2 the next four, and so on. */
  tiered?: boolean;
  restarts?: number;
  /** Injectable so tests are deterministic. */
  random?: () => number;
}

// ---------------------------------------------------------------------------

export function shuffle<T>(items: T[], random: () => number): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/**
 * Who plays this round.
 *
 * Fewest games played is a hard priority, so nobody sits twice before everyone
 * has sat once. Ties break toward whoever has sat out more, then randomly so
 * the same person isn't always the one bumped.
 */
export function selectSeated(
  players: GenPlayer[],
  seats: number,
  history: SessionHistory,
  random: () => number,
): { seated: GenPlayer[]; sittingOut: GenPlayer[] } {
  if (players.length <= seats) return { seated: [...players], sittingOut: [] };

  const ranked = shuffle(players, random).sort((a, b) => {
    const played = (history.gamesPlayed[a.id] ?? 0) - (history.gamesPlayed[b.id] ?? 0);
    if (played !== 0) return played;
    return (history.sitOuts[b.id] ?? 0) - (history.sitOuts[a.id] ?? 0);
  });

  return { seated: ranked.slice(0, seats), sittingOut: ranked.slice(seats) };
}

/** Lower is better. Every term is documented in SPEC.md §6.2. */
export function roundCost(
  courts: Court[],
  ratingOf: Map<string, number>,
  history: SessionHistory,
  weights: Weights,
  genderOf?: Map<string, Gender>,
): number {
  let cost = 0;

  for (const court of courts) {
    const [a1, a2] = court.teamA;
    const [b1, b2] = court.teamB;

    const ra1 = ratingOf.get(a1)!;
    const ra2 = ratingOf.get(a2)!;
    const rb1 = ratingOf.get(b1)!;
    const rb2 = ratingOf.get(b2)!;

    cost += weights.balance * Math.abs((ra1 + ra2) / 2 - (rb1 + rb2) / 2);

    cost +=
      weights.partner *
      ((history.partnerCounts[pairKey(a1, a2)] ?? 0) +
        (history.partnerCounts[pairKey(b1, b2)] ?? 0));

    cost +=
      weights.opponent *
      ((history.opponentCounts[pairKey(a1, b1)] ?? 0) +
        (history.opponentCounts[pairKey(a1, b2)] ?? 0) +
        (history.opponentCounts[pairKey(a2, b1)] ?? 0) +
        (history.opponentCounts[pairKey(a2, b2)] ?? 0));

    const ratings = [ra1, ra2, rb1, rb2];
    cost += weights.spread * (Math.max(...ratings) - Math.min(...ratings));

    if (weights.gender !== 0 && genderOf) {
      const g = (id: string) => genderOf.get(id) ?? "unspecified";
      if (matchViolates(g(a1), g(a2), g(b1), g(b2))) return Infinity;
    }
  }

  return cost;
}

/** Chunk a flat seating order into courts: [A1 A2 | B1 B2] per court. */
function toCourts(order: GenPlayer[]): Court[] {
  const courts: Court[] = [];
  for (let i = 0; i + 3 < order.length; i += 4) {
    courts.push({
      courtNo: courts.length + 1,
      teamA: [order[i].id, order[i + 1].id],
      teamB: [order[i + 2].id, order[i + 3].id],
    });
  }
  return courts;
}

/**
 * Randomized-restart hill climbing.
 *
 * Exhaustive search is out — 16 players across 4 courts is more arrangements
 * than we can enumerate per tap. Random restarts plus pairwise-swap descent
 * lands on a good round in single-digit milliseconds, which is what matters
 * when someone is standing on a court waiting.
 */
export function generateRound(
  players: GenPlayer[],
  courtCount: number,
  history: SessionHistory = emptyHistory(),
  options: GenerateOptions = {},
): Round {
  const { format = "balanced", tiered = false, restarts = 200, random = Math.random } = options;

  const courts = Math.max(0, Math.min(courtCount, Math.floor(players.length / 4)));
  if (courts === 0) return { courts: [], sittingOut: players.map((p) => p.id) };

  const { seated, sittingOut } = selectSeated(players, courts * 4, history, random);
  const ratingOf = new Map(players.map((p) => [p.id, p.rating]));
  const genderOf = new Map<string, Gender>(
    players.map((p) => [p.id, p.gender ?? "unspecified"]),
  );

  const base =
    format === "manual" || format === "custom" ? WEIGHTS.balanced : WEIGHTS[format];
  const weights: Weights = {
    ...base,
    // Under ~12 players partner repeats are forced by the maths, so penalising
    // them hard just distorts the balance term for no benefit. Not applied to
    // `regular`, where avoiding repeats is the entire point.
    partner:
      format === "balanced" && players.length < SMALL_GROUP
        ? SMALL_GROUP_PARTNER_WEIGHT
        : base.partner,
    spread: tiered ? base.spread * 8 : base.spread,
    balance: tiered ? 0 : base.balance,
  };

  const score = (order: GenPlayer[]) =>
    roundCost(toCourts(order), ratingOf, history, weights, genderOf);

  let bestOrder: GenPlayer[] | null = null;
  let bestCost = Infinity;

  for (let attempt = 0; attempt < Math.max(1, restarts); attempt++) {
    // Tiered mode gets one rating-sorted attempt as a near-optimal starting
    // point. Every other mode must always shuffle: in social play every
    // arrangement costs the same, so a sorted seed would never be improved on
    // and "random partners" would silently become "sorted by rating".
    let order =
      tiered && attempt === 0
        ? [...seated].sort((a, b) => b.rating - a.rating)
        : shuffle(seated, random);
    // Any MM-v-FF court can be made mixed without changing who plays/rests.
    if (format === "gender") for (let i=0;i<order.length;i+=4) {
      const g=(j:number)=>order[i+j].gender ?? "unspecified";
      if (matchViolates(g(0),g(1),g(2),g(3))) [order[i+1],order[i+2]]=[order[i+2],order[i+1]];
    }
    let cost = score(order);

    // Descend until no single swap improves things.
    let improved = true;
    while (improved) {
      improved = false;
      for (let i = 0; i < order.length && !improved; i++) {
        for (let j = i + 1; j < order.length; j++) {
          const candidate = [...order];
          [candidate[i], candidate[j]] = [candidate[j], candidate[i]];
          const candidateCost = score(candidate);
          if (candidateCost < cost - 1e-9) {
            order = candidate;
            cost = candidateCost;
            improved = true;
            break;
          }
        }
      }
    }

    if (cost < bestCost) {
      bestCost = cost;
      bestOrder = order;
    }
  }

  return { courts: toCourts(bestOrder!), sittingOut: sittingOut.map((p) => p.id) };
}

/** Fold a generated round back into the history the next round will see. */
export function applyRound(history: SessionHistory, round: Round): SessionHistory {
  const next: SessionHistory = {
    partnerCounts: { ...history.partnerCounts },
    opponentCounts: { ...history.opponentCounts },
    gamesPlayed: { ...history.gamesPlayed },
    sitOuts: { ...history.sitOuts },
  };

  for (const court of round.courts) {
    const [a1, a2] = court.teamA;
    const [b1, b2] = court.teamB;

    next.partnerCounts[pairKey(a1, a2)] = (next.partnerCounts[pairKey(a1, a2)] ?? 0) + 1;
    next.partnerCounts[pairKey(b1, b2)] = (next.partnerCounts[pairKey(b1, b2)] ?? 0) + 1;

    for (const a of [a1, a2]) {
      for (const b of [b1, b2]) {
        next.opponentCounts[pairKey(a, b)] = (next.opponentCounts[pairKey(a, b)] ?? 0) + 1;
      }
    }
    for (const id of [a1, a2, b1, b2]) {
      next.gamesPlayed[id] = (next.gamesPlayed[id] ?? 0) + 1;
    }
  }

  for (const id of round.sittingOut) {
    next.sitOuts[id] = (next.sitOuts[id] ?? 0) + 1;
  }

  return next;
}

/** One round as its games, each a1 a2 b1 b2: how the database keeps it. */
export type Games = Array<[string, string, string, string]>;

/**
 * What a night's rounds add up to for the people here now. Someone here who
 * wasn't on court sat that round out, including anyone who hadn't arrived yet.
 */
export function historyOf(rounds: Games[], present: string[]): SessionHistory {
  return rounds
    .filter((games) => games.length > 0)
    .reduce((history, games) => {
      const playing = new Set(games.flat());
      return applyRound(history, {
        courts: games.map(([a1, a2, b1, b2], i) => ({
          courtNo: i + 1,
          teamA: [a1, a2],
          teamB: [b1, b2],
        })),
        sittingOut: present.filter((id) => !playing.has(id)),
      });
    }, emptyHistory());
}
