// Dates render in the desk's time zone, so server and browser agree. Each screen's frame sets it before anything
// inside it renders. There's one desk per server, and Larkmoor's zone only ever replaces it for Larkmoor's pages.
let zone = "America/New_York";

export const setTimeZone = (timeZone: string) => {
  zone = timeZone;
};

export const money = (amount: number) => {
  const cents = Number.isInteger(amount) ? 0 : 2;
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: cents,
    maximumFractionDigits: cents,
  }).format(amount);
};

/** Money held in whole cents, written by the same rule as every other amount: $200, or $12.50. */
export const moneyFromCents = (cents: number) => money(cents / 100);

export const dateOnly = (value: string) => {
  // A plain calendar date is that date everywhere. It has no time zone to convert from.
  const isPlain = /^\d{4}-\d{2}-\d{2}$/.test(value);
  const date = isPlain ? new Date(`${value}T12:00:00Z`) : new Date(value);
  return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: isPlain ? "UTC" : zone }).format(date);
};

/** A week's first day, without the year the last day already gives. */
export const dateNoYear = (value: string) => dateOnly(value).replace(/, \d{4}$/, "");

export const dateTime = (value: string) => {
  const date = new Date(value);
  const day = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: zone }).format(date);
  const time = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone: zone }).format(date);
  return `${day} at ${time}`;
};

/** "3:42 PM", in the desk's time zone. */
export const timeOnly = (value: string) => new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone: zone }).format(new Date(value));

/** "today at 9:14 PM", or "on Nov 5 at 2:30 PM". For something that happened on this desk recently. */
export const whenWords = (value: string, now: string) => {
  const day = (instant: string) => new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: zone }).format(new Date(instant));
  const time = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone: zone }).format(new Date(value));
  return day(value) === day(now) ? `today at ${time}` : `on ${day(value)} at ${time}`;
};

const WORDS = ["No", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve"];
export const countWord = (count: number) => WORDS[count] ?? String(count);
export const plural = (count: number, one: string, many: string) => (count === 1 ? one : many);

/**
 * Joins optional parts into sentences. A blank part vanishes along with its period, so no line can ever
 * start with a stray one. Every line built from optional fields goes through here.
 */
export const sentences = (...parts: (string | false | null | undefined)[]) =>
  parts
    .map((part) => (part || "").trim())
    .filter(Boolean)
    .map((part) => (/[.!?]$/.test(part) ? part : `${part}.`))
    .join(" ");

/** A comma list of optional parts, as one sentence's worth of words. Blank parts vanish here too. */
export const listOf = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(", ");

/** "Sam owns this. Due Nov 5, 2026." The date is optional, and a step with none says so. */
export const ownerLine = (step: { owner: string; by?: string }) => sentences(`${step.owner} owns this`, step.by ? `Due ${dateOnly(step.by)}` : "No date set");

export const compact = (value: number) => new Intl.NumberFormat("en-US").format(value);

/** Groups a digest for reading: a1b2c3d4 e5f6a7b8 ... */
export const fingerprint = (digest: string) => `${digest.slice(0, 8)} ${digest.slice(8, 16)} ${digest.slice(16, 24)}`;
