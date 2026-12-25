/**
 * A "no" written for the person who tapped the button: "need four players
 * present", "score every game first".
 *
 * On the live site React hides the message of anything a server action throws;
 * the browser gets "Minified React error #441" in its place. From v2.0 until
 * v2.4 that is what organizers saw, because the development server does pass
 * the message on. What React always passes on is `digest`, the field that
 * redirect() travels in, so a refusal carries its sentence there.
 *
 * Any other error stays hidden, as it should: a database error is not for
 * players to read. refusal.test.ts checks that Next still leaves a digest it
 * is given alone.
 */
const PREFIX = "REFUSED;";

export class Refusal extends Error {
  readonly digest: string;

  constructor(message: string) {
    super(message);
    this.name = "Refusal";
    this.digest = PREFIX + message;
  }
}

/** The sentence a refusal carried, on either side of the wire. Null for any other error. */
export function refusalText(error: unknown): string | null {
  if (typeof error !== "object" || error === null || !("digest" in error)) return null;
  const digest = String(error.digest);
  return digest.startsWith(PREFIX) ? digest.slice(PREFIX.length) : null;
}
