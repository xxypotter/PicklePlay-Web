import { startTransition, type FormEvent } from "react";

/**
 * Sends the create or edit form and leaves it as it is.
 *
 * React resets a `<form action={fn}>` whenever the action finishes, also when
 * all it did was refuse. The title and the date were gone, "Counts toward
 * ratings" was ticked again, and a dropdown went back to its first choice while
 * still sending the old one. A form sent from its submit handler is not reset.
 *
 * Both forms also have `autoComplete="off"`. Without it, a browser coming Back
 * refills what it had on screen and doesn't tell React: the form showed courts
 * 12 and 13 and would have sent 1 and 2. It has to be on the form, because on an
 * iPhone a list ignores its own.
 */
export function sendSessionForm(event: FormEvent<HTMLFormElement>, action: (form: FormData) => void) {
  event.preventDefault();
  const form = new FormData(event.currentTarget);
  // The server can't know the phone's timezone, so convert here. No date, or one
  // that can't be (year 20266), goes as blank and the server asks for it.
  const at = new Date(String(form.get("startsAtLocal")));
  form.set("startsAt", Number.isNaN(at.getTime()) ? "" : at.toISOString());
  startTransition(() => action(form));
}
