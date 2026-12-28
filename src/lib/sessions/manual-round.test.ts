import { describe, expect, it } from "vitest";
import { checkManualRound, seatsNow, seatSide, type Pairing } from "./manual-round";

/** Eight people who turned up, and one who didn't. */
const HERE = new Set(["p1", "p2", "p3", "p4", "p5", "p6", "p7", "p8"]);
const court = (a: string, b: string, c: string, d: string): Pairing => [a, b, c, d];

describe("checkManualRound", () => {
  it("accepts a single court", () => {
    const got = checkManualRound([court("p1", "p2", "p3", "p4")], 2, HERE);
    expect(got.ok).toBe(true);
    if (got.ok) expect(got.pairings).toEqual([["p1", "p2", "p3", "p4"]]);
  });

  it("accepts the placement round this feature exists for", () => {
    // First team against second, third against fourth — the request itself.
    const got = checkManualRound(
      [court("p1", "p2", "p3", "p4"), court("p5", "p6", "p7", "p8")],
      2,
      HERE,
    );
    expect(got.ok).toBe(true);
  });

  it("rejects an empty round", () => {
    expect(checkManualRound([], 2, HERE)).toMatchObject({
      ok: false,
      error: "err.manualNeedsCourt",
    });
  });

  it("rejects more matches than there are courts", () => {
    const got = checkManualRound(
      [court("p1", "p2", "p3", "p4"), court("p5", "p6", "p7", "p8")],
      1,
      HERE,
    );
    expect(got).toMatchObject({ ok: false, error: "err.manualTooManyCourts" });
    if (!got.ok) expect(got.values).toEqual({ courts: 1 });
  });

  it("rejects a court that isn't four people", () => {
    for (const bad of [
      ["p1", "p2", "p3"],
      ["p1", "p2", "p3", "p4", "p5"],
      ["p1", "p2", "p3", ""],
      [],
    ]) {
      expect(checkManualRound([bad], 2, HERE)).toMatchObject({
        ok: false,
        error: "err.manualIncomplete",
      });
    }
  });

  it("rejects the same player twice on one court", () => {
    expect(checkManualRound([court("p1", "p1", "p2", "p3")], 2, HERE)).toMatchObject({
      ok: false,
      error: "err.manualDuplicatePlayer",
    });
  });

  it("rejects the same player on two courts", () => {
    // Easy to do by hand and impossible to play, so it has to be caught.
    const got = checkManualRound(
      [court("p1", "p2", "p3", "p4"), court("p1", "p5", "p6", "p7")],
      2,
      HERE,
    );
    expect(got).toMatchObject({ ok: false, error: "err.manualDuplicatePlayer" });
  });

  it("rejects anyone not on tonight's roster", () => {
    /*
     * The check the client cannot be trusted to make. A perfectly shaped round
     * naming somebody who was marked out, or who belongs to another session, is
     * the case that matters — so the roster is passed in from the server.
     */
    expect(checkManualRound([court("p1", "p2", "p3", "stranger")], 2, HERE)).toMatchObject({
      ok: false,
      error: "err.manualNotAttending",
    });
  });

  it("rejects shapes the type system said were impossible", () => {
    // It is a POST endpoint; the types are a hint, not a guarantee.
    for (const junk of [null, undefined, "p1", 7, {}, [null], [[1, 2, 3, 4]]]) {
      expect(checkManualRound(junk, 2, HERE).ok).toBe(false);
    }
  });

  it("allows an empty roster to reject everything rather than throwing", () => {
    expect(checkManualRound([court("p1", "p2", "p3", "p4")], 2, new Set())).toMatchObject({
      ok: false,
      error: "err.manualNotAttending",
    });
  });
});

describe("the slots on screen", () => {
  const here = (id: string) => HERE.has(id);

  it("gives a court that opens up later four empty slots", () => {
    // Seven were here when the page opened, or nobody had a team yet: too few for
    // this court. Without slots it counted as filled, and the round was refused.
    expect(seatsNow([], 1, here)).toEqual([null, null, null, null]);
    expect(seatsNow(["p1", "p2", "p3", "p4"], 2, here)).toEqual(["p1", "p2", "p3", "p4", null, null, null, null]);
  });

  it("frees the players on a court that can't be filled any more", () => {
    expect(seatsNow(["p1", null, null, null, "p2", "p3", "p4", "p5"], 1, here)).toEqual(["p1", null, null, null]);
  });

  it("empties the slot of somebody who left, or who changed teams", () => {
    expect(seatsNow(["p1", "gone", "p3", "p4"], 1, here)).toEqual(["p1", null, "p3", "p4"]);
    const team = new Map([["p1", 1], ["p2", 2], ["p3", 2]]);
    const onTheirSide = (id: string, seat: number) => team.get(id) === seatSide(seat);
    expect(seatsNow(["p1", "p2", "p3", null], 1, onTheirSide)).toEqual(["p1", null, "p3", null]);
  });
});

describe("team vs team", () => {
  const sides = new Map([...HERE].map((id, i) => [id, i < 4 ? (1 as const) : (2 as const)]));

  it("stores team 1 first, whichever side of the court it was put on", () => {
    const got = checkManualRound([court("p1", "p2", "p5", "p6"), court("p7", "p8", "p3", "p4")], 2, HERE, sides);
    expect(got).toEqual({ ok: true, pairings: [["p1", "p2", "p5", "p6"], ["p3", "p4", "p7", "p8"]] });
  });

  it.each([
    ["teammates against each other", court("p1", "p2", "p3", "p4")],
    ["a mixed pair", court("p1", "p5", "p2", "p6")],
    ["three from one team", court("p1", "p2", "p3", "p5")],
  ])("refuses %s", (_, match) => {
    expect(checkManualRound([match], 2, HERE, sides)).toEqual({ ok: false, error: "err.manualSides" });
  });

  it("refuses somebody who has no team yet", () => {
    const got = checkManualRound([court("p1", "p2", "p5", "p6")], 2, HERE, new Map([...sides, ["p6", null]]));
    expect(got).toEqual({ ok: false, error: "err.manualSides" });
  });
});
