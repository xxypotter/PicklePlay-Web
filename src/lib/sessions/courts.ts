/**
 * Which courts a session uses.
 *
 * Organizers used to type them on one line with commas in between. "1-3", or
 * "1，2，3" with the comma a Chinese keyboard gives, counted as ONE court, and
 * the refusal that followed was about the number of players. Now the form asks
 * how many, then which, from lists (components/CourtsField), and sends one
 * field per court. The rules here are shared by the form and the server.
 */
import type { DictKey } from "@/lib/i18n/dictionaries/en";
import type { T, Values } from "@/lib/i18n/translate";
import { minCourtsFor } from "./limits";

/** What the list offers. Of the first 56 sessions, one was on higher courts; those are typed. */
export const COURT_NUMBERS = Array.from({ length: 10 }, (_, i) => String(i + 1));
export const COURT_NAME_MAX = 16;

/** What people write around court numbers and between them. */
const AROUND = /courts?|and|to|through|thru|[第号號球场場地到至和与與跟]/gi;

/** The numbers in "3号场" or "1 to 3", where there is nothing else; none in "12A" or "3号(2楼)". */
const numbersIn = (name: string): string[] =>
  /\p{L}/u.test(name.replace(AROUND, "")) ? [] : (name.match(/\d+/g) ?? []);

/** Several courts typed as one name: "1, 2", "1、2", "1-3号场", "1 to 3". */
const isList = (name: string) => /[,;、]/.test(name) || numbersIn(name).length > 1;

/**
 * Spaces off the ends, and "１２" or "，" from a Chinese keyboard made plain.
 * "Court 12", "#12" and "12号场" are court 12: every player reads it in their own
 * language, and it can't be used next to a 12 from the list.
 */
const clean = (typed: string): string => {
  const name = typed.normalize("NFKC").trim();
  const numbers = numbersIn(name);
  return numbers.length === 1 ? numbers[0] : name;
};

/** Exactly `count` courts: the last ones go, or the next free numbers join. */
export function resizeCourts(courts: readonly string[], count: number): string[] {
  const next = courts.slice(0, count);
  while (next.length < count) {
    const taken = next.map(clean);
    const highest = Math.max(0, ...taken.map(Number).filter(Number.isFinite));
    const free = COURT_NUMBERS.filter((n) => !taken.includes(n));
    next.push(free.find((n) => Number(n) > highest) ?? free[0]);
  }
  return next;
}

/** The same courts, with more added when the format that was chosen needs more. */
export const courtsForFormat = (courts: readonly string[], format: string): string[] =>
  resizeCourts(courts, Math.max(courts.length, minCourtsFor(format)));

/** One field per court, so a blank one is refused rather than quietly dropped. */
export const courtsFrom = (form: FormData): string[] =>
  form.getAll("courtNames").map((name) => clean(String(name)));

/** What is wrong with these courts, as the text to show, or null if nothing is. */
export function courtProblem(courts: readonly string[], max: number): [DictKey, Values?] | null {
  const names = courts.map(clean);
  const given = names.filter(Boolean).map((name) => name.toLowerCase());
  if (names.length > max) return ["err.maxCourts", { max }];
  if (names.some(isList)) return ["err.courtList"];
  if (names.some((name) => name.length > COURT_NAME_MAX)) return ["err.courtNameLong"];
  if (new Set(given).size !== given.length) return ["err.courtsDistinct"];
  if (names.length === 0 || given.length !== names.length) return ["err.nameCourt"];
  return null;
}

/** "3", "B" and "12A" need the word Court; "Center court" or "中央场" is already a name. */
const isWord = (name: string) => /\p{L}{3}|\p{Script=Han}/u.test(name);

/** One court as players see it. The word "Court" is translated, a name never is. */
export const courtTitle = (t: T, name: string | number): string =>
  isWord(String(name)) ? String(name) : t("schedule.court", { name });

/** All of a session's courts on one line: "Courts 1, 2" or "Center court, Court 3". */
export const courtsTitle = (t: T, names: readonly string[]): string =>
  names.some(isWord)
    ? names.map((name) => courtTitle(t, name)).join(", ")
    : t.plural("card.courts", names.length, { names: names.join(", ") });
