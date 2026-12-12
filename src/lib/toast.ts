/**
 * A toast: a short slip that says what just happened, then goes. It is for the eyes only. Every message it shows is
 * already said by a status line on the page, so screen readers hear it once, not twice.
 */
export const TOAST_EVENT = "inkfast:toast";

export function toast(message: string) {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(TOAST_EVENT, { detail: message }));
}
