/**
 * Shared auth types.
 *
 * Kept out of actions.ts because a "use server" module may only export async
 * functions, and out of permissions.ts/session.ts because those import each
 * other and would form a cycle.
 */

export type Role = "player" | "admin" | "superadmin";

/*
 * The display labels used to live here. They're `role.player` and friends in
 * the dictionary now, so a role reads in whatever language the viewer chose.
 */

export interface FormState {
  error?: string;
  /** Which field to focus, so mobile users aren't hunting for the problem. */
  field?: string;
  /** Confirmation for an action whose success isn't visible on screen. */
  ok?: string;
  /**
   * What was typed, except a PIN, for the boxes to start from again. React blanks
   * a `<form action>` when its action ends, also when it was only refused. Create
   * and Edit get around that by sending from onSubmit. Sign-up and sign-in must
   * not: tapped before the page's script has loaded, the browser sends the form
   * by itself, and without `action` the PIN would be in the address.
   */
  typed?: Record<string, string>;
}
