import { describe, expect, it } from "vitest";
import { makeT } from "@/lib/i18n/translate";
import { COURT_NUMBERS, courtProblem, courtTitle, courtsForFormat, courtsFrom, courtsTitle, resizeCourts } from "./courts";

const sent = (...names: string[]) => {
  const form = new FormData();
  for (const name of names) form.append("courtNames", name);
  return courtsFrom(form);
};

describe("resizeCourts: changing how many courts", () => {
  it.each([
    [["1", "2"], 3, ["1", "2", "3"]],
    [["1", "2"], 4, ["1", "2", "3", "4"]],
    [["1", "2", "3", "4"], 2, ["1", "2"]],
    [["5", "6"], 3, ["5", "6", "7"]],
    [["3", "7"], 4, ["3", "7", "8", "9"]],
    [["Center"], 3, ["Center", "1", "2"]],
    [["5", ""], 3, ["5", "", "6"]],
    [["1", "Court 2"], 3, ["1", "Court 2", "3"]],
    [["1", "2"], 2, ["1", "2"]],
  ])("%j to %i is %j", (before, count, after) => {
    expect(resizeCourts(before, count)).toEqual(after);
  });

  it("goes back to the lowest free number after the end of the list", () => {
    expect(resizeCourts(["1", "10"], 4)).toEqual(["1", "10", "2", "3"]);
    expect(resizeCourts(["9", "10"], 3)).toEqual(["9", "10", "1"]);
    expect(resizeCourts(["12", "13"], 3)).toEqual(["12", "13", "1"]);
  });

  it("never offers the same court twice and never changes the list it was given", () => {
    for (const first of COURT_NUMBERS) for (const second of COURT_NUMBERS) {
      if (first === second) continue;
      const before = [first, second], six = resizeCourts(before, 6);
      expect(six.slice(0, 2)).toEqual(before);
      expect(new Set(six).size).toBe(6);
      expect(six.every((n) => COURT_NUMBERS.includes(n))).toBe(true);
      expect(before).toEqual([first, second]);
    }
  });
});

describe("courtsForFormat: choosing another format", () => {
  it.each([
    [["5", "6"], "mlp", ["5", "6", "7", "8"]],
    [["12", "13"], "mlp", ["12", "13", "1", "2"]],
    [["Center court"], "swiss", ["Center court", "1", "2", "3"]],
    [["1", "2", "3", "4", "5"], "mlp", ["1", "2", "3", "4", "5"]],
    [["12", "13"], "regular", ["12", "13"]],
    [["1", "2", "3", "4", "5", "6"], "regular", ["1", "2", "3", "4", "5", "6"]],
  ])("keeps the courts already picked: %j for %s is %j", (picked, format, after) => {
    expect(courtsForFormat(picked, format)).toEqual(after);
  });
});

describe("courtProblem: one rule for the form and the server", () => {
  it.each([[["1"]], [["1", "2"]], [["3", "7"]], [["12", "13"]], [["Center court", "3"]], [["中央场", "1"]],
    [["B-2", "12A"]], [["Hall 2 Court 3", "#5"]], [["1号场", "2号场"]], [["3号(2楼)", "2楼3号"]], [["Court 1", "2"]],
    [["2F-3", "Sân 1"]]])("accepts %j", (courts) => {
    expect(courtProblem(courts, 4)).toBeNull();
  });

  it.each(["1,2,3", "1，2，3", "1、2、3", "1;2", "1；2", "1-3", "1 - 3", "1–3", "1~3", "1～3", "1 2 3", "1/2", "1&2", "1和2", "1到3", "１，２", "North, South",
    "1-3号场", "1到3号", "1号到3号", "1和2号场", "1號到3號", "1号场 2号场", "第1到第3", "1至3号场地", "1 to 3", "1 and 2", "Courts 1-3", "court 1 & 2"])(
    "says %j is more than one court",
    (typed) => {
      expect(courtProblem([typed], 4)).toEqual(["err.courtList"]);
      expect(courtProblem(["5", typed], 4)).toEqual(["err.courtList"]);
    },
  );

  it("refuses too many, a repeat, a long name and a missing one", () => {
    expect(courtProblem(["1", "2", "3", "4", "5"], 4)).toEqual(["err.maxCourts", { max: 4 }]);
    expect(courtProblem(["1", "2", "3", "4", "5"], 6)).toBeNull();
    expect(courtProblem(["2", "2"], 4)).toEqual(["err.courtsDistinct"]);
    expect(courtProblem(["Center", " CENTER "], 4)).toEqual(["err.courtsDistinct"]);
    expect(courtProblem(["１２", "12"], 4)).toEqual(["err.courtsDistinct"]);
    for (const again of ["Court 1", "court 1", "#1", "1号", "1号场", "1 號場", "第1号", "场地1", "1号球场"]) {
      expect(courtProblem(["1", again], 4), again).toEqual(["err.courtsDistinct"]);
    }
    expect(courtProblem(["x".repeat(17)], 4)).toEqual(["err.courtNameLong"]);
    expect(courtProblem(["x".repeat(16)], 4)).toBeNull();
    expect(courtProblem(["1", ""], 4)).toEqual(["err.nameCourt"]);
    expect(courtProblem(["1", "   "], 4)).toEqual(["err.nameCourt"]);
    expect(courtProblem([], 4)).toEqual(["err.nameCourt"]);
  });

  it("puts a name still to be typed last, so it never hides a real mistake", () => {
    expect(courtProblem(["2", "2", ""], 4)).toEqual(["err.courtsDistinct"]);
    expect(courtProblem(["1-3", ""], 4)).toEqual(["err.courtList"]);
  });
});

describe("courtsFrom: what the server reads", () => {
  it("is one court per field, trimmed, with a Chinese keyboard's wide characters made plain", () => {
    expect(sent("1", "2")).toEqual(["1", "2"]);
    expect(sent(" Center court ", "１２", "中央场")).toEqual(["Center court", "12", "中央场"]);
  });

  it("reads a number with the word court around it as the number, so it shows in everyone's language", () => {
    expect(sent("Court 21", "22号场", "#3", "001")).toEqual(["21", "22", "3", "001"]);
    expect(sent("Center court", "VIP 1", "12A", "3号(2楼)", "0")).toEqual(["Center court", "VIP 1", "12A", "3号(2楼)", "0"]);
  });

  it("keeps a blank one, so it is refused instead of leaving a court short", () => {
    expect(sent("1", "")).toEqual(["1", ""]);
    expect(courtProblem(sent("1", ""), 4)).toEqual(["err.nameCourt"]);
    expect(courtProblem(sent(), 4)).toEqual(["err.nameCourt"]);
  });

  it("refuses the one line that the form used to send, rather than reading it as a single court", () => {
    expect(courtProblem(sent("1, 2"), 4)).toEqual(["err.courtList"]);
  });
});

describe("how players see a court", () => {
  const en = makeT("en"), hans = makeT("zh-Hans"), hant = makeT("zh-Hant");

  it("adds the word Court to a number or a letter, never to a name", () => {
    expect(["3", "12A", "B", "B-2", 6].map((n) => courtTitle(en, n))).toEqual(["Court 3", "Court 12A", "Court B", "Court B-2", "Court 6"]);
    expect(["Center court", "North", "中央场", "Court 5", "Sân 3"].map((n) => courtTitle(en, n))).toEqual(["Center court", "North", "中央场", "Court 5", "Sân 3"]);
    expect([courtTitle(hans, "3"), courtTitle(hans, "中央场"), courtTitle(hant, "3"), courtTitle(hant, "Center")]).toEqual(["3 号场", "中央场", "3 號場", "Center"]);
  });

  it("lists numbers the way it always has, and spells out a mix", () => {
    expect(courtsTitle(en, ["1", "2"])).toBe("Courts 1, 2");
    expect(courtsTitle(en, ["7"])).toBe("Court 7");
    expect(courtsTitle(hans, ["1", "2"])).toBe("场地 1, 2");
    expect(courtsTitle(en, ["Center court", "3"])).toBe("Center court, Court 3");
    expect(courtsTitle(hans, ["中央场", "3"])).toBe("中央场, 3 号场");
  });
});
