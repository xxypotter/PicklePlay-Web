import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import "next/dist/server/node-environment-baseline"; // has to come before the next line
import { createReactServerErrorHandler } from "next/dist/server/app-render/create-error-handler";
import { describe, expect, it } from "vitest";
import { PermissionError } from "./auth/policy";
import { Refusal, refusalText } from "./refusal";

/** What a browser on the live site is given: Next's digest, and React's own message in place of ours. */
const onLiveSite = (thrown: unknown) => {
  const digest = createReactServerErrorHandler(false, false, new Map(), () => {})(thrown);
  return Object.assign(new Error("Minified React error #441"), { digest });
};

describe("Refusal", () => {
  it("keeps its sentence when the live site hides the message", () => {
    const sentence = "这种排阵已不适用; refresh the page — \"again\"";
    expect(refusalText(onLiveSite(new Refusal(sentence)))).toBe(sentence);
    expect(refusalText(onLiveSite(new PermissionError("Not your session.")))).toBe("Not your session.");
  });

  it("says nothing about any other error", () => {
    expect(refusalText(onLiveSite(new Error('relation "players" does not exist')))).toBeNull();
    for (const other of [null, undefined, "REFUSED;x", new Error("REFUSED;x"), { digest: 7 }]) {
      expect(refusalText(other)).toBeNull();
    }
  });

  it("is what every translated refusal on the server throws", () => {
    // A plain Error would leave the organizer with "That didn't work" and no reason.
    const plain = (readdirSync("src", { recursive: true }) as string[])
      .filter((file) => file.endsWith(".ts") && !file.endsWith(".test.ts"))
      .filter((file) => /throw new Error\((t|\(await getT\(\)\))\(/.test(readFileSync(join("src", file), "utf8")));
    expect(plain).toEqual([]);
  });
});
