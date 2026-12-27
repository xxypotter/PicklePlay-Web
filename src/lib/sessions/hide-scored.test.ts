import { describe, expect, it } from "vitest";
import { hideScoredCookie, hideScoredEntry, isHideScored } from "./hide-scored";

const tonight = { id: "11111111-1111-4111-8111-111111111111", status: "live" };
const nextWeek = { id: "22222222-2222-4222-8222-222222222222", status: "live" };

/** `document.cookie` after these assignments, as far as this needs a browser. */
function browser(...assigned: string[]): string {
  const jar = new Map<string, string>([["pp_locale", "en"]]);
  for (const entry of assigned) {
    const [pair, ...attributes] = entry.split("; ");
    const [name, value] = pair.split("=");
    if (attributes.includes("max-age=0")) jar.delete(name);
    else jar.set(name, value);
  }
  return [...jar].map(([name, value]) => `${name}=${value}`).join("; ");
}

const cookieFor = (session: { id: string; status: string }, playerId?: string) => {
  const name = hideScoredCookie(session, playerId);
  if (name === null) throw new Error("not remembered");
  return name;
};

describe("Hide scored matches, remembered", () => {
  it("starts unchecked, stays checked, and is forgotten when unchecked", () => {
    const name = cookieFor(tonight, "ann");
    expect(isHideScored(browser(), name)).toBe(false);
    expect(isHideScored("", name)).toBe(false);
    expect(isHideScored(browser(hideScoredEntry(name, true)), name)).toBe(true);
    expect(isHideScored(browser(hideScoredEntry(name, true), hideScoredEntry(name, false)), name)).toBe(false);
  });

  it("belongs to one player in one session", () => {
    const cookies = browser(hideScoredEntry(cookieFor(tonight, "ann"), true));
    expect(isHideScored(cookies, cookieFor(tonight, "ann"))).toBe(true);
    expect(isHideScored(cookies, cookieFor(tonight, "bob"))).toBe(false);
    expect(isHideScored(cookies, cookieFor(tonight))).toBe(false);
    expect(isHideScored(cookies, cookieFor(nextWeek, "ann"))).toBe(false);
  });

  it("keeps two players on one phone apart", () => {
    const ann = cookieFor(tonight, "ann");
    const bob = cookieFor(tonight, "bob");
    const cookies = browser(hideScoredEntry(ann, true), hideScoredEntry(bob, true), hideScoredEntry(bob, false));
    expect(isHideScored(cookies, ann)).toBe(true);
    expect(isHideScored(cookies, bob)).toBe(false);
  });

  it("is not remembered once the session has finished", () => {
    expect(hideScoredCookie({ ...tonight, status: "open" }, "ann")).toBe(hideScoredCookie(tonight, "ann"));
    expect(hideScoredCookie({ ...tonight, status: "closed" }, "ann")).toBeNull();
  });

  it("lasts longer than a session can stay open, and reaches every page", () => {
    const entry = hideScoredEntry(cookieFor(tonight, "ann"), true);
    const seconds = Number(/max-age=(\d+)/.exec(entry)?.[1]);
    expect(seconds).toBeGreaterThan(48 * 60 * 60);
    expect(entry).toContain("; path=/;");
  });
});
