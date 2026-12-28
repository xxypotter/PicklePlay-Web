import { describe, expect, it } from "vitest";
import { makeT } from "@/lib/i18n/translate";
import type { CurrentRound, RoundMatch } from "./queries";
import { shareDescription, type ShareableSession } from "./share";
import { playedFor, sidesFrom, teamNames, teamNamesFrom, teamNamesProblem, teamRanking, teamScore } from "./versus";

const t = makeT("en");
const form = (...fields: Array<[string, string]>) => {
  const fd = new FormData();
  for (const [name, value] of fields) fd.append(name, value);
  return fd;
};
const game = (scoreA: number | null, scoreB: number | null) => ({ scoreA, scoreB });

describe("team names", () => {
  it("come off the form tidied, and a blank one is fine", () => {
    expect(teamNamesFrom(form(["teamNames", "  Red   Team "], ["teamNames", ""]))).toEqual(["Red Team", ""]);
    expect(teamNamesProblem(["Red Team", ""])).toBeNull();
    expect(teamNamesProblem(["", ""])).toBeNull();
    expect(teamNamesProblem([])).toBeNull();
  });

  it("must be different, and short enough for a phone", () => {
    expect(teamNamesProblem(["Red", " red "])).toEqual(["err.teamNamesSame"]);
    expect(teamNamesProblem(["R".repeat(21), "Blue"])).toEqual(["err.teamNameLong", { max: 20 }]);
    expect(teamNamesProblem(["R".repeat(20), "Blue"])).toBeNull();
  });

  it("fall back to Team 1 and Team 2 in the reader's language", () => {
    expect(teamNames(t, ["Red", ""])).toEqual(["Red", "Team 2"]);
    expect(teamNames(t, null)).toEqual(["Team 1", "Team 2"]);
    expect(teamNames(makeT("zh-Hans"), null)).toEqual(["第 1 队", "第 2 队"]);
  });
});

it("reads who is on which team off the form", () => {
  const sides = sidesFrom(form(["side1", "a"], ["side2", "b"], ["side1", "c"], ["invite", "d"]));
  expect([...sides]).toEqual([["a", 1], ["c", 1], ["b", 2]]);
});

describe("teamRanking", () => {
  it("puts the team with more wins first, whatever the points", () => {
    const { teams, tied } = teamRanking([game(11, 0), game(9, 11), game(9, 11)]);
    expect(teams).toEqual([{ side: 2, wins: 2, points: 22 }, { side: 1, wins: 1, points: 29 }]);
    expect(tied).toBe(false);
  });

  it("goes to total points when the wins are level", () => {
    const { teams, tied } = teamRanking([game(11, 9), game(3, 11)]);
    expect(teams.map((x) => [x.side, x.wins, x.points])).toEqual([[2, 1, 20], [1, 1, 14]]);
    expect(tied).toBe(false);
  });

  it("is a tie only when the points are level too, and before the first score", () => {
    expect(teamRanking([game(11, 9), game(9, 11)]).tied).toBe(true);
    expect(teamRanking([]).tied).toBe(true);
    expect(teamRanking([game(null, null)]).teams.map((x) => x.wins)).toEqual([0, 0]);
  });
});

it("writes the score with team 1 first, whoever is ahead", () => {
  expect(teamScore(t, ["Red", "Blue"], [game(11, 5), game(4, 11), game(6, 11)])).toBe("Red 1–2 Blue");
});

it("knows the team a player played for after they have left the roster", () => {
  const person = (id: string) => ({ id, username: id, avatar: null });
  const match = { teamA: ["a", "b"].map(person), teamB: ["c", "d"].map(person) } as RoundMatch;
  const rounds = [{ id: "r", index: 1, stage: "robin", matches: [match] }] as CurrentRound[];
  expect([...playedFor(rounds, ["Red", "Blue"])]).toEqual([["a", "Red"], ["b", "Red"], ["c", "Blue"], ["d", "Blue"]]);
});

describe("a shared link", () => {
  const session: ShareableSession = {
    title: "Red vs Blue", startsAt: new Date("2027-01-03T01:00:00Z"), location: null, courtNames: ["1", "2", "3", "4"],
    maxPlayers: 16, status: "closed", signedUp: 16, format: "versus", teamNames: ["Red", "Blue"],
    results: [game(11, 5), game(11, 9), game(4, 11)],
  };

  it("says who won once the event is over", () => {
    expect(shareDescription(session, t, "en")).toMatch(/· Finished · Red 2–1 Blue$/);
  });

  it("says nothing about teams before that, or on any other night", () => {
    expect(shareDescription({ ...session, status: "open" }, t, "en")).not.toContain("Red");
    expect(shareDescription({ ...session, results: [] }, t, "en")).toMatch(/0 matches played$/);
    expect(shareDescription({ ...session, format: "regular" }, t, "en")).toMatch(/3 matches played$/);
  });

  it("gives the time where the club plays, in winter and in summer, whatever clock the server is on", () => {
    // Intl puts a narrow no-break space before PM.
    const says = (startsAt: string) => shareDescription({ ...session, startsAt: new Date(startsAt) }, t, "en").replace(/\s/g, " ");
    expect(says("2027-01-03T01:00:00Z")).toMatch(/^Sat, Jan 2, 7:00 PM · /);
    expect(says("2027-07-04T00:00:00Z")).toMatch(/^Sat, Jul 3, 7:00 PM · /);
  });
});
