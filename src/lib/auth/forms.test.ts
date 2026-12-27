import { createElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import LoginForm from "@/app/login/LoginForm";
import RegisterForm from "@/app/register/RegisterForm";
import { makeT } from "@/lib/i18n/translate";
import type { FormState } from "./types";

/** The answer the form just got, and which side of "Do you have a DUPR?" it is on. */
const now = vi.hoisted(() => ({ state: {} as FormState, hasDupr: true }));
vi.mock("@/lib/i18n/client", () => ({ useT: () => makeT("en") }));
vi.mock("./actions", () => ({ loginAction: vi.fn(), registerAction: vi.fn() }));
vi.mock("react", async (real) => ({
  ...(await real<typeof import("react")>()),
  useActionState: () => [now.state, () => {}, false],
  useState: (first: unknown) => [first === true ? now.hasDupr : first, () => {}],
}));

beforeEach(() => { now.state = {}; now.hasDupr = true; });

/** What each box starts from, which is also what React puts back when it blanks the form. */
function boxes(form: ReactElement) {
  const html = renderToStaticMarkup(form);
  const inputs = [...html.matchAll(/<input[^>]*>/g)].map(([tag]) => [
    tag.match(/ name="([^"]*)"/)![1], tag.match(/ value="([^"]*)"/)?.[1] ?? "",
  ]);
  const level = html.match(/<option[^>]*selected=""[^>]*>(.*?)<\/option>/)?.[1];
  return { ...Object.fromEntries(inputs), ...(level && { level }) } as Record<string, string>;
}

/** The first element of a kind in what a component returns. */
function find(node: ReactNode, type: string): ReactElement | undefined {
  if (Array.isArray(node)) return node.map((child) => find(child, type)).find(Boolean);
  if (!isValidElement<{ children?: ReactNode }>(node)) return undefined;
  return node.type === type ? node : find(node.props.children, type);
}

describe("after a refusal", () => {
  it("sign-in keeps the username, and only the PIN has to be typed again", () => {
    now.state = { error: "Wrong username or PIN.", field: "pin", typed: { username: "Jason" } };
    expect(boxes(createElement(LoginForm, { next: "/s/1" }))).toEqual({ next: "/s/1", username: "Jason", pin: "" });
  });

  it("sign-up keeps the username, DUPR and reliability", () => {
    now.state = { error: "That name is taken.", field: "username", typed: { username: "Jason", dupr: "4.125", reliability: "80", skill: "" } };
    expect(boxes(createElement(RegisterForm))).toMatchObject({ username: "Jason", dupr: "4.125", reliability: "80", pin: "", pinConfirm: "" });
  });

  it("sign-up keeps the level of somebody without a DUPR", () => {
    now.hasDupr = false;
    expect(boxes(createElement(RegisterForm)).level).toBe("Choose your level…");
    now.state = { error: "That name is taken.", field: "username", typed: { username: "Jason", dupr: "", reliability: "", skill: "beginner" } };
    expect(boxes(createElement(RegisterForm))).toMatchObject({ username: "Jason", level: makeT("en")("skill.beginner"), pin: "", pinConfirm: "" });
    // React leaves a list that is on screen on its old default, so it has to be a new one.
    expect(find(RegisterForm({}), "select")!.key).toBe("beginner");
  });
});

it.each([["sign-in", LoginForm], ["sign-up", RegisterForm]])(
  "%s has an action, so a form sent before the page's script has loaded never puts the PIN in the address",
  (_, form) => {
    expect(renderToStaticMarkup(createElement(form)).match(/<form[^>]*>/)![0]).toContain(" action=");
  },
);
