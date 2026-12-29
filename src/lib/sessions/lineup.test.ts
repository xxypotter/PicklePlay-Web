import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import SessionForm from "@/app/sessions/new/SessionForm";
import EditForm from "@/app/s/[id]/edit/EditForm";
import type { Side } from "@/lib/matchmaking/generator";
import { copySourceFrom, OFFERED_FORMATS as formats, seatsCarryOver, type CopyableSession } from "./copy";
import { maxCourtsFor, minCourtsFor } from "./limits";
import {
  groupPairsFrom,
  inGroup,
  isSeat,
  isWhole,
  pairGameText,
  pairNamesOf,
  pairPlaces,
  pairRowsFrom,
  playableGames,
  playersIn,
  playersOf,
  withoutPair,
  type Seat,
} from "./lineup";
import type { CurrentRound, RoundMatch } from "./queries";

const person = (id: string, seat?: [Side, number, number]) => ({
  playerId: id,
  username: id,
  side: seat?.[0] ?? null,
  groupNo: seat?.[1] ?? null,
  seatNo: seat?.[2] ?? null,
});
/** Everybody a full event needs, named after their seat: "1A1" and "1A2" are team 1's first pair in Group A. */
const full = (groupPairs: number[]) =>
  groupPairs.flatMap((pairs, g) =>
    Array.from({ length: 2 * pairs }, (_, i) => i + 1).flatMap((seat) =>
      ([1, 2] as const).map((side) => person(`${side}${"AB"[g]}${seat}`, [side, g + 1, seat])),
    ),
  );

describe("seats and pairs", () => {
  it("two seats a pair, in the groups there are", () => {
    const seat = (side: number, group: number, n: number) => isSeat([4, 6], { side, group, seat: n } as Seat);
    expect(seat(1, 1, 8) && seat(2, 2, 12)).toBe(true);
    expect([seat(1, 1, 9), seat(1, 2, 13), seat(1, 3, 1), seat(3, 1, 1), seat(1, 1, 0), seat(1, 0, 1), seat(1, 1, 1.5)]).toEqual(
      Array(7).fill(false),
    );
  });

  it("reads each pair from its two seats, Group A first and team 1 before team 2", () => {
    const places = pairPlaces([1, 1], [person("ana", [1, 1, 2]), person("ben", [2, 2, 1]), person("cat")]);
    expect(places.map((p) => [p.side, p.group, p.pair, p.players.map((x) => x?.username ?? null)])).toEqual([
      [1, 1, 1, [null, "ana"]],
      [2, 1, 1, [null, null]],
      [1, 2, 1, [null, null]],
      [2, 2, 1, ["ben", null]],
    ]);
    expect(places.some(isWhole)).toBe(false);
  });

  it("counts a seat the event no longer has as no pair, after the groups were made smaller", () => {
    const people = [person("ana", [1, 1, 1]), person("ben", [1, 1, 5]), person("cat", [2, 2, 1]), person("dan")];
    expect(withoutPair([2], people).map((p) => p.username)).toEqual(["ben", "cat", "dan"]);
  });

  it("has games only between pairs that have both players, team 1's two first", () => {
    const people = full([2, 1]);
    const places = pairPlaces([2, 1], people);
    expect(playableGames([2, 1], places)).toHaveLength(5);
    expect(playersOf(places, { group: 1, one: 2, two: 1 })!.map((p) => p.playerId)).toEqual(["1A3", "1A4", "2A1", "2A2"]);

    const short = pairPlaces([2, 1], people.filter((p) => p.playerId !== "2A3"));
    expect(playableGames([2, 1], short).map(pairGameText)).toEqual(["A1-A1", "A2-A1", "B1-B1"]);
    expect(playersOf(short, { group: 1, one: 1, two: 2 })).toBeNull();
    expect(playersOf(short, { group: 2, one: 1, two: 2 })).toBeNull(); // no such pair
  });

  it("names a game by its two pairs", () => {
    expect(pairNamesOf(pairGameText({ group: 2, one: 5, two: 1 }))).toEqual(["B5", "B1"]);
  });
});

describe("the group sizes a form sends", () => {
  const sent = (...sizes: string[]) => {
    const form = new FormData();
    for (const n of sizes) form.append("groupPairs", n);
    return groupPairsFrom(form);
  };
  it("are one or two groups of up to eight pairs, and everything follows from them", () => {
    expect(sent("4", "6")).toEqual([4, 6]);
    expect(sent("4", "0")).toEqual([4]);
    expect(sent("8")).toEqual([8]);
    for (const bad of [[], ["0"], ["0", "6"], ["9", "0"], ["4", "9"], ["4", "x"], ["4.5"], ["-1"], ["4", "6", "2"]]) {
      expect(sent(...bad), String(bad)).toBeNull();
    }
    expect(playersIn([4, 6])).toBe(40);
    expect([minCourtsFor("versus_pairs"), maxCourtsFor("versus_pairs")]).toEqual([1, 6]);
  });
});

describe("a group's table", () => {
  let n = 0;
  const game = (pairs: [string, string], a: string[], b: string[], score?: [number, number], voided = false): RoundMatch => {
    const player = (id: string) => ({ id, username: id, avatar: `photo of ${id}` });
    return {
      id: String(n++), courtNo: 1, courtLabel: "Court 1", stageLabel: null, voided, pairs,
      completed: !!score && !voided, scoreA: score?.[0] ?? null, scoreB: score?.[1] ?? null,
      teamA: a.map(player), teamB: b.map(player),
    };
  };
  const inRounds = (...matches: RoundMatch[]): CurrentRound[] => [{ id: "r", index: 1, stage: "robin", matches }];

  it("ranks its pairs by wins, then points, and keeps a pair's record when somebody takes over", () => {
    const people = full([2, 1]).map((p) => (p.playerId === "1A2" ? person("sub", [1, 1, 2]) : p));
    const rounds = inRounds(
      game(["A1", "A1"], ["1A1", "1A2"], ["2A1", "2A2"], [11, 5]), // before the substitute
      game(["A1", "A2"], ["1A1", "sub"], ["2A3", "2A4"], [11, 9]),
      game(["A2", "A1"], ["1A3", "1A4"], ["2A1", "2A2"], [4, 11]),
      game(["A2", "A2"], ["1A3", "1A4"], ["2A3", "2A4"], [11, 2], true), // voided
      game(["B1", "B1"], ["1B1", "1B2"], ["2B1", "2B2"], [11, 0]),
    );
    const rows = pairRowsFrom(rounds, 1, pairPlaces([2, 1], people), new Map([["sub", 0.02]]));
    expect(rows.map((r) => [r.pair, r.wins, r.losses, r.pointsFor - r.pointsAgainst])).toEqual([
      [{ side: 1, name: "A1" }, 2, 0, 8],
      [{ side: 2, name: "A1" }, 1, 1, 1],
      [{ side: 2, name: "A2" }, 0, 1, -2],
      [{ side: 1, name: "A2" }, 0, 1, -7],
    ]);
    expect(rows[0].players.map((p) => p.username)).toEqual(["1A1", "sub"]);
    expect(rows[0].players[1].avatar).toBe("photo of sub");
    expect(rows[0].deltas).toEqual([
      { id: "1A1", username: "1A1", delta: null },
      { id: "sub", username: "sub", delta: 0.02 },
    ]);
    expect(rounds[0].matches.filter(inGroup(2))).toHaveLength(1);
  });

  it("has only the pairs that have played", () => {
    const rounds = inRounds(
      game(["A1", "A1"], ["1A1", "1A2"], ["2A1", "2A2"]),
      game(["A2", "A2"], ["1A3", "1A4"], ["2A3", "2A4"], [3, 11]),
    );
    const rows = pairRowsFrom(rounds, 1, pairPlaces([2], full([2])), new Map());
    expect(rows.map((r) => r.pair)).toEqual([{ side: 2, name: "A2" }, { side: 1, name: "A2" }]);
  });
});

describe("the forms and a copy", () => {
  const source: CopyableSession = {
    title: "Red vs Blue", location: null, startsAt: new Date("2027-01-17T18:00:00.000Z"), courtNames: ["1", "2", "3", "4", "5"],
    maxPlayers: 41, format: "versus_pairs", teamNames: ["Red", "Blue"], groupPairs: [4, 6], notes: null, rated: false, isPrivate: true,
  };

  it("a copy has the groups, all its courts, and as many players as they need", () => {
    const copy = copySourceFrom(source, true);
    expect([copy.groupPairs, copy.courts.length, copy.maxPlayers, copy.teamNames]).toEqual([[4, 6], 5, 40, ["Red", "Blue"]]);
    expect(copySourceFrom({ ...source, format: "regular", groupPairs: null }, true).groupPairs).toBeUndefined();
  });

  it("keeps the seats of those still coming, as far as the new groups have them", () => {
    const seats: Record<string, Seat> = {
      ana: { side: 1, group: 1, seat: 1 }, ben: { side: 1, group: 2, seat: 11 }, cat: { side: 2, group: 1, seat: 2 }, dan: { side: 2, group: 1, seat: 3 },
    };
    expect(Object.keys(seatsCarryOver(seats, [4, 5], 36, ["ana", "ben", "cat"]))).toEqual(["ana", "cat"]);
    expect(Object.keys(seatsCarryOver(seats, [4, 5], 1, ["cat", "ana"]))).toEqual(["cat"]); // Ana is on the waitlist
    expect(seatsCarryOver(seats, null, 40, ["ana"])).toEqual({});
    expect(seatsCarryOver(undefined, [4, 6], 40, ["ana"])).toEqual({});
  });

  it("a copy of a session that hasn't ended is one to test with", () => {
    const form = (copy: Partial<ReturnType<typeof copySourceFrom>>) =>
      renderToStaticMarkup(createElement(SessionForm, {
        roster: [], formats, canMakePrivate: true, copy: { ...copySourceFrom({ ...source, rated: true, isPrivate: false }, true), ...copy },
      }));
    const ticked = (html: string, name: string) => new RegExp(`name="${name}" checked=""`).test(html);
    const test = form({ testCopy: true });
    expect(test).toContain('value="Test: Red vs Blue"');
    expect([ticked(test, "rated"), ticked(test, "isPrivate")]).toEqual([false, true]);
    const again = form({});
    expect(again).toContain('value="Red vs Blue"');
    expect([ticked(again, "rated"), ticked(again, "isPrivate")]).toEqual([true, false]);
  });

  it("ask for the pairs instead of a number of players", () => {
    const create = renderToStaticMarkup(createElement(SessionForm, { roster: [], formats, copy: copySourceFrom(source, true) }));
    const edit = renderToStaticMarkup(createElement(EditForm, {
      formats,
      session: { ...source, id: "s1", startsAtIso: source.startsAt.toISOString(), courtNames: source.courtNames, teamNames: ["Red", "Blue"], groupPairs: [4, 6], confirmed: 0 },
    }));
    for (const html of [create, edit]) {
      expect(html).not.toContain('name="maxPlayers"');
      expect(html.match(/name="groupPairs"/g)).toHaveLength(2);
      expect(html).toContain("40 players · 52 games · 11 rounds on 5 courts");
    }
    expect(edit).toContain('name="isPrivate" checked=""');
  });
});
