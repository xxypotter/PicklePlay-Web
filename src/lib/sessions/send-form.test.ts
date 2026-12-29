import { createElement, type FormEvent } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import EditForm from "@/app/s/[id]/edit/EditForm";
import SessionForm from "@/app/sessions/new/SessionForm";
import { makeT } from "@/lib/i18n/translate";
import { formatsFor } from "./copy";
import { sendSessionForm } from "./send-form";

vi.mock("@/lib/i18n/client", () => ({ useT: () => makeT("en") }));
vi.mock("./actions", () => ({ createSessionAction: vi.fn() }));
vi.mock("./edit-actions", () => ({ updateSessionAction: vi.fn() }));

/** Node has FormData but no forms, so here a form is the list of its boxes. */
type Boxes = [name: string, value: string][];
const Real = FormData;
beforeAll(() => {
  vi.stubGlobal("FormData", class extends Real {
    constructor(boxes: Boxes = []) {
      super();
      for (const [name, value] of boxes) this.append(name, value);
    }
  });
});
afterAll(() => { vi.unstubAllGlobals(); });

function send(...boxes: Boxes) {
  const action = vi.fn<(form: FormData) => void>(), preventDefault = vi.fn();
  sendSessionForm({ preventDefault, currentTarget: boxes } as unknown as FormEvent<HTMLFormElement>, action);
  expect(action).toHaveBeenCalledTimes(1);
  return { form: action.mock.calls[0][0], preventDefault };
}

describe("sending the create or edit form", () => {
  it("sends every box, and stops the browser from doing it a second time", () => {
    const { form, preventDefault } = send(["title", "Saturday"], ["courtNames", "12"], ["courtNames", "Center court"]);
    expect(preventDefault).toHaveBeenCalledTimes(1);
    expect(form.get("title")).toBe("Saturday");
    expect(form.getAll("courtNames")).toEqual(["12", "Center court"]);
  });

  it("turns the organizer's clock into an instant", () => {
    const startsAt = String(send(["startsAtLocal", "2027-01-02T18:30"]).form.get("startsAt"));
    expect(startsAt).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:00\.000Z$/);
    const there = new Date(startsAt);
    expect([there.getFullYear(), there.getMonth(), there.getDate(), there.getHours(), there.getMinutes()]).toEqual([2027, 0, 2, 18, 30]);
  });

  it.each(["", "20266-01-02T18:00"])("still sends when the date is %j, so the server can ask for one", (typed) => {
    expect(send(["startsAtLocal", typed]).form.get("startsAt")).toBe("");
  });
});

describe("the create and edit forms", () => {
  const session = {
    id: "s1", title: "Saturday", location: "ERA", startsAtIso: "2027-01-02T18:30:00.000Z", courtNames: ["12", "Center court"],
    maxPlayers: 12, format: "regular", teamNames: null, groupPairs: null, rated: true, isPrivate: null, notes: null, confirmed: 0,
  };

  const formsFor = (role: "admin" | "superadmin", format = "regular") => {
    const me = { id: "x", role };
    return [
      createElement(SessionForm, { roster: [], formats: formatsFor(me) }),
      createElement(EditForm, { session: { ...session, format }, formats: formatsFor(me, format) }),
    ].map((form) => renderToStaticMarkup(form));
  };
  const cards = (html: string) => [...html.matchAll(/<button[^>]*aria-pressed="(true|false)"[^>]*><span[^>]*>([^<]*)/g)].map((m) => m[2]);

  it("offer team vs team to a super admin only", () => {
    const teamEvents = ["Team vs team", "Team vs team (pairs)"];
    for (const html of formsFor("superadmin")) expect(cards(html)).toEqual(expect.arrayContaining(teamEvents));
    for (const html of formsFor("admin")) {
      expect(cards(html)).toHaveLength(8);
      expect(html).not.toContain("Team vs team");
    }
    // An admin whose session is a team event already doesn't lose its format by editing the title.
    expect(cards(formsFor("admin", "versus")[1]).filter((name) => teamEvents.includes(name))).toEqual(["Team vs team"]);
  });

  const formats = formatsFor({ id: "x", role: "admin" });
  it.each([
    ["create", createElement(SessionForm, { roster: [], formats })],
    ["edit", createElement(EditForm, { session, formats })],
  ])("%s keeps what was typed after a refusal, and sends what it shows after Back", (_, form) => {
    const tag = renderToStaticMarkup(form).match(/<form[^>]*>/)![0].toLowerCase();
    expect(tag).not.toContain("action="); // React empties a form that has one.
    expect(tag).toContain('autocomplete="off"');
  });
});
