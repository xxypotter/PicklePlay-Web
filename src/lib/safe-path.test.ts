import { describe, expect, it } from "vitest";
import { safePath } from "./safe-path";

describe("safePath", () => {
  it.each(["/", "/s/0b9c-1f", "/leaderboard?tab=male", "/p/dev_ana?from=/leaderboard?tab=male", "/me?x=%2F%2Fa"])(
    "follows %s",
    (path) => expect(safePath(path)).toBe(path),
  );

  it.each([
    "https://example.com",
    "//example.com",
    "///example.com",
    "/\\example.com",
    "\\\\example.com",
    "/.//example.com",
    "/s/..//example.com",
    "/\t/example.com",
    "/s/1\n",
    "javascript:alert(1)",
    "s/1",
    "",
    undefined,
    // ?next=a&next=b arrives as a list.
    ["/s/1", "//example.com"],
  ])("refuses %j", (value) => {
    expect(safePath(value)).toBe("/");
    expect(safePath(value, "/me")).toBe("/me");
  });
});
