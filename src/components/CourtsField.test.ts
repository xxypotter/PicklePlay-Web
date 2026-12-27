import { createElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { Locale } from "@/lib/i18n/config";
import { makeT } from "@/lib/i18n/translate";
import CourtsField from "./CourtsField";

const shown = vi.hoisted(() => ({ locale: "en" as Locale }));
vi.mock("@/lib/i18n/client", () => ({ useT: () => makeT(shown.locale) }));
// Every box is as it first appears, so that a test can call the control without a page.
vi.mock("react", async (real) => ({ ...(await real<typeof import("react")>()), useState: (first: unknown) => [first, () => {}] }));

/** The control as it first appears: each list's choices, what is chosen, and what would be sent. */
function open(courts: string[], format = "regular", locale: Locale = "en") {
  shown.locale = locale;
  const html = renderToStaticMarkup(createElement(CourtsField, { courts, format, onChange: () => {} }));
  const lists = [...html.matchAll(/<select[^>]*>(.*?)<\/select>/g)].map(([, options]) => ({
    choices: [...options.matchAll(/<option[^>]*>(.*?)<\/option>/g)].map((m) => m[1]),
    chosen: options.match(/<option[^>]*selected=""[^>]*>(.*?)<\/option>/)?.[1],
  }));
  return {
    html,
    count: lists[0],
    courts: lists.slice(1),
    sent: [...html.matchAll(/type="hidden" name="courtNames" value="([^"]*)"/g)].map((m) => m[1]),
    boxes: [...html.matchAll(/<input class="field[^>]*value="([^"]*)"/g)].map((m) => m[1]),
  };
}

type Box = ReactElement<{ children?: ReactNode; onChange: (e: { target: { value: string } }) => void }>;

/** The control's lists and name boxes in order, as React holds them. */
function boxesIn(node: ReactNode): Box[] {
  if (Array.isArray(node)) return node.flatMap(boxesIn);
  if (!isValidElement<{ children?: ReactNode; onChange?: unknown }>(node)) return [];
  if (typeof node.type === "function") return boxesIn((node.type as (props: unknown) => ReactNode)(node.props));
  return [...(node.props.onChange ? [node as Box] : []), ...boxesIn(node.props.children)];
}

/** What the form is told after one box changes: to a value, or to the last choice in its list. */
function change(courts: string[], box: number, to?: string) {
  const onChange = vi.fn<(courts: string[]) => void>();
  const changed = boxesIn(createElement(CourtsField, { courts, format: "regular", onChange }))[box];
  const last = [changed.props.children].flat(2).filter(isValidElement<{ value: string }>).at(-1);
  changed.props.onChange({ target: { value: to ?? last!.props.value } });
  expect(onChange).toHaveBeenCalledTimes(1);
  return onChange.mock.calls[0][0];
}

describe("CourtsField", () => {
  it("opens a new session on two courts, 1 and 2, with nothing to type", () => {
    const form = open(["1", "2"]);
    expect(form.count).toEqual({ choices: ["1 court", "2 courts", "3 courts", "4 courts"], chosen: "2 courts" });
    expect(form.courts.map((c) => c.chosen)).toEqual(["Court 1", "Court 2"]);
    expect(form.courts[0].choices).toEqual([...Array.from({ length: 20 }, (_, i) => `Court ${i + 1}`), "Other name…"]);
    expect(form.sent).toEqual(["1", "2"]);
    expect(form.boxes).toEqual([]);
  });

  it.each(["mlp", "swiss"])("offers only the four to six courts %s can use", (format) => {
    expect(open(["1", "2", "3", "4"], format).count).toEqual({ choices: ["4 courts", "5 courts", "6 courts"], chosen: "4 courts" });
  });

  it("goes on showing six courts, and says so, after a switch to a format that takes four", () => {
    const form = open(["1", "2", "3", "4", "5", "6"]);
    expect(form.count).toEqual({ choices: ["1 court", "2 courts", "3 courts", "4 courts", "6 courts"], chosen: "6 courts" });
    expect(form.html).toContain("4 courts maximum.");
    expect(form.sent).toHaveLength(6);
  });

  it("opens a saved name in its box, a number past the list too, without taking the keyboard", () => {
    const form = open(["Center court", "3", "24"]);
    expect(form.courts.map((c) => c.chosen)).toEqual(["Other name…", "Court 3", "Other name…"]);
    expect(form.boxes).toEqual(["Center court", "24"]);
    expect(form.sent).toEqual(["Center court", "3", "24"]);
    expect(form.html.toLowerCase()).not.toContain("autofocus");
  });

  it("explains a list typed into one box, but not a name still to be typed", () => {
    expect(open(["1，2，3"]).html).toContain("One name per box. Choose how many courts above.");
    expect(open(["1-3"]).html).toContain("One name per box. Choose how many courts above.");
    const waiting = open(["", "2"]);
    expect(waiting.html).not.toContain("Type a name for each court.");
    expect(waiting.html).toContain("Players see these on their matchup.");
  });

  it("adds or drops courts with the number, and changes only the court that was picked", () => {
    expect(change(["1", "2"], 0, "4")).toEqual(["1", "2", "3", "4"]);
    expect(change(["12", "13", "14"], 0, "1")).toEqual(["12"]);
    expect(change(["1", "2", "3"], 2, "12")).toEqual(["1", "12", "3"]);
  });

  it("waits for a name after Other name…, sends what is typed, and takes a number again", () => {
    expect(change(["1", "2"], 2)).toEqual(["1", ""]);
    expect(change(["1", ""], 3, "Center court")).toEqual(["1", "Center court"]);
    expect(change(["1", "Center court"], 2, "7")).toEqual(["1", "7"]);
  });

  it("speaks Chinese", () => {
    const hans = open(["1", "2"], "regular", "zh-Hans"), hant = open(["1", "2"], "regular", "zh-Hant");
    expect([hans.count.chosen, hans.courts[1].chosen, hans.courts[0].choices.at(-1)]).toEqual(["2 块场地", "2 号场", "其他名称…"]);
    expect([hant.count.chosen, hant.courts[1].chosen, hant.courts[0].choices.at(-1)]).toEqual(["2 面場地", "2 號場", "其他名稱…"]);
  });
});
