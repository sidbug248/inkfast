import type { Receipt } from "./types";

export type Week = { start: string; end: string };

/** The calendar date of an instant, in a given time zone, as yyyy-mm-dd. */
export function dayIn(instant: string, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit", timeZone }).format(new Date(instant));
  return parts;
}

/** The Monday to Sunday holding this moment. */
export function weekOf(instant: string, timeZone: string): Week {
  const today = new Date(`${dayIn(instant, timeZone)}T12:00:00Z`);
  const sinceMonday = (today.getUTCDay() + 6) % 7;
  const day = (offset: number) => new Date(today.getTime() + offset * 86400000).toISOString().slice(0, 10);
  return { start: day(-sinceMonday), end: day(6 - sinceMonday) };
}

/**
 * What this week's answer is about: everything still open, whenever it was opened, plus whatever was
 * signed or recorded this week. Open work never falls off the desk just because the week turned over.
 */
export function belongsToWeek(receipt: Receipt, week: Week, timeZone: string) {
  if (receipt.provenance === "rebuilt") return false;
  // Work taken back before anyone signed it stays in sight for the week it was withdrawn in. It doesn't vanish.
  if (receipt.status === "withdrawn") {
    if (!receipt.withdrawn) return false;
    const day = dayIn(receipt.withdrawn.at, timeZone);
    return day >= week.start && day <= week.end;
  }
  if (receipt.status === "waiting" || receipt.status === "needs_fix") return true;
  const when = receipt.status === "stamped" && receipt.stamp ? receipt.stamp.stamped_at : receipt.created_at;
  const day = dayIn(when, timeZone);
  return day >= week.start && day <= week.end;
}
