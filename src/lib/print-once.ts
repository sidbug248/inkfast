// Which receipts this browser has already watched print. The print plays on the first open of each
// receipt and never again, so this list is the only thing that decides it. It lives apart from the
// demo state because a script in the page head reads it before React is awake.
export const PRINTED_KEY = "receipts-printed-v1";

function readList(): string[] {
  try {
    const raw = window.localStorage.getItem(PRINTED_KEY);
    const list: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list.filter((id): id is string => typeof id === "string") : [];
  } catch {
    return [];
  }
}

export const hasPrinted = (id: string) => readList().includes(id);

export function markPrinted(id: string) {
  try {
    const list = readList();
    if (!list.includes(id)) window.localStorage.setItem(PRINTED_KEY, JSON.stringify([...list, id]));
  } catch {
    // Storage can be refused. The receipt then prints again next time, which is harmless.
  }
}

export function clearPrinted() {
  try {
    window.localStorage.removeItem(PRINTED_KEY);
  } catch {
    // Nothing to clear.
  }
}

/**
 * Runs in the document head before first paint, so a receipt that is about to print is never seen
 * whole for a frame first. It marks the receipt printed and asks the stylesheet to run the feed.
 * Kept as a string because it must ship inline. Mirrors readList and markPrinted above.
 */
export const printScript = `try{var m=location.pathname.match(/^\\/(receipts|verify)\\/([^\\/]+)\\/?$/);if(m){var k=${JSON.stringify(
  PRINTED_KEY,
)},l=JSON.parse(localStorage.getItem(k)||"[]");if(l.indexOf(m[2])<0){if(!matchMedia("(prefers-reduced-motion: reduce)").matches)document.documentElement.dataset.print="pending";l.push(m[2]);localStorage.setItem(k,JSON.stringify(l))}}}catch(e){}`;
