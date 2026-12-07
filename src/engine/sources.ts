// Sources that are files on this computer: fingerprinted when a receipt is signed, and watched afterwards. When
// one changes, Inkfast adds a dated note to the signed receipt, chained onto its seal. What was signed never
// changes. Web links are never fetched unless a person presses "Check this link now". Runs only on the server.
import { createHash } from "node:crypto";
import { lookup } from "node:dns/promises";
import { closeSync, openSync, readSync, statSync } from "node:fs";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { isIP } from "node:net";
import type { DatabaseSync } from "node:sqlite";
import { isNetworkPath } from "@/lib/local-path";
import { isGap, type LocalFile, type Source, type SourceChange } from "@/lib/types";
import { addSourceChange, nowOn, Refused } from "./desk";
import { getReceipt, listAddenda, listReceipts, logEvent } from "./records";
import { envOf } from "@/lib/env.mjs";

/** The biggest file Inkfast fingerprints. Bigger ones are noted by size only. */
export const MAX_FINGERPRINT_BYTES = 512 * 1024 * 1024;

/** SHA-256 of a file, read in pieces so a big one doesn't fill memory. */
function hashFile(path: string): string {
  const hash = createHash("sha256");
  const handle = openSync(path, "r");
  try {
    const chunk = Buffer.alloc(1024 * 1024);
    let read: number;
    while ((read = readSync(handle, chunk, 0, chunk.length, null)) > 0) hash.update(chunk.subarray(0, read));
  } finally {
    closeSync(handle);
  }
  return hash.digest("hex");
}

/** A file's fingerprint now, or why there isn't one. */
export function fingerprint(path: string, at: string): LocalFile {
  try {
    const info = statSync(path);
    if (!info.isFile()) return { path, missing: true, at };
    if (info.size > MAX_FINGERPRINT_BYTES) return { path, size: info.size, too_big: true, at };
    return { path, sha256: hashFile(path), size: info.size, at };
  } catch {
    return { path, missing: true, at };
  }
}

/**
 * At signing: every source that's a file on this computer gets its fingerprint, inside the seal. A file on another
 * computer is only opened when the signer said yes (`network`), because opening it sends that computer this one's
 * sign-in. Without a yes it's never touched, and the seal says so with not_read.
 */
export function fingerprintSources(sources: Source[] | { missing: true; reason: string }, at: string, network = false, read: (path: string, at: string) => LocalFile = fingerprint) {
  if (isGap(sources)) return sources;
  return sources.map((source) => {
    if (!source.local) return source;
    if (isNetworkPath(source.local.path) && !network) return { ...source, local: { path: source.local.path, at, not_read: true as const } };
    return { ...source, local: read(source.local.path, at) };
  });
}

/** The sources that are files on another computer, which signing asks about first. */
export const networkSources = (sources: Source[] | { missing: true; reason: string }) => (isGap(sources) ? [] : sources.filter((source) => source.local && isNetworkPath(source.local.path)));

// What was last seen of each watched file, so an unchanged file isn't read again. Kept for this server's life.
const seen = globalThis as typeof globalThis & { __receiptsWatch?: { at: number; files: Map<string, { size: number; mtime: number; sha: string | null }> } };

/**
 * Looks at every signed receipt's source files, at most once a minute unless asked. A file whose fingerprint no
 * longer matches what was last noted gets a dated "added later" note on its receipt. Returns how many it added.
 */
export function watchSourceFiles(db: DatabaseSync, force = false): number {
  const state = (seen.__receiptsWatch ??= { at: 0, files: new Map() });
  // INKFAST_SOURCE_WATCH_SECONDS only exists so tests needn't wait a minute between looks.
  const every = (Number(envOf("SOURCE_WATCH_SECONDS") ?? 60) || 0) * 1000;
  if (!force && Date.now() - state.at < every) return 0;
  state.at = Date.now();
  let noted = 0;
  for (const row of listReceipts(db)) {
    if (row.state !== "stamped" || isGap(row.doc.sources)) continue;
    const addenda = listAddenda(db, row.doc.id);
    if (addenda.some((addendum) => addendum.field === "withdrawal")) continue;
    row.doc.sources.forEach((source, index) => {
      if (!source.local?.sha256 && !source.local?.missing) return;
      // What's known now: the last change noted, or the fingerprint taken at signing.
      const last = addenda.filter((addendum) => addendum.field === "source_changed" && (addendum.value as SourceChange).source === index).at(-1);
      const known = last ? (last.value as SourceChange).now : (source.local.sha256 ?? null);
      const key = `${row.doc.id}/${index}`;
      let now: string | null;
      try {
        const info = statSync(source.local.path);
        const cached = state.files.get(key);
        if (cached && cached.size === info.size && cached.mtime === info.mtimeMs) now = cached.sha;
        else {
          now = info.isFile() && info.size <= MAX_FINGERPRINT_BYTES ? hashFile(source.local.path) : null;
          state.files.set(key, { size: info.size, mtime: info.mtimeMs, sha: now });
        }
      } catch {
        now = null;
        state.files.delete(key);
      }
      if (now === known) return;
      addSourceChange(db, row.doc.id, { source: index, title: source.title, now, private: source.private } as SourceChange);
      noted += 1;
    });
  }
  return noted;
}

// ---- "Check this link now": the one place a source link is fetched, and only when a person asks ----

const BLOCKED_V4 = [/^0\./, /^10\./, /^127\./, /^169\.254\./, /^172\.(1[6-9]|2\d|3[01])\./, /^192\.168\./, /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./, /^22[4-9]\./, /^2[3-5]\d\./];
const isPrivateAddress = (address: string) => {
  if (isIP(address) === 4) return BLOCKED_V4.some((range) => range.test(address));
  const lower = address.toLowerCase();
  return lower === "::" || lower === "::1" || lower.startsWith("fc") || lower.startsWith("fd") || lower.startsWith("fe80") || lower.startsWith("::ffff:") || lower.startsWith("ff");
};

/** Only the tests may name a host on this computer to fetch from, so they never reach the internet. */
const testHost = () => envOf("LINK_CHECK_TEST_HOST");

type Fetched = { status: number; sha256: string | null; bytes: number; location?: string };

/** One GET, to an address already checked, with the connection pinned to that address so a name can't move. */
function getOnce(url: URL, address: string, family: number): Promise<Fetched> {
  return new Promise((resolve, reject) => {
    const send = url.protocol === "https:" ? httpsRequest : httpRequest;
    const req = send(
      url,
      { method: "GET", headers: { "User-Agent": "Inkfast link check", Accept: "*/*" }, lookup: ((_host: string, options: { all?: boolean }, done: (error: null, found: unknown, family?: number) => void) => (options?.all ? done(null, [{ address, family }]) : done(null, address, family))) as never, timeout: 10000 },
      (response) => {
        const hash = createHash("sha256");
        let bytes = 0;
        response.on("data", (chunk: Buffer) => {
          bytes += chunk.length;
          if (bytes > 5 * 1024 * 1024) {
            req.destroy();
            resolve({ status: response.statusCode ?? 0, sha256: null, bytes });
            return;
          }
          hash.update(chunk);
        });
        response.on("end", () => resolve({ status: response.statusCode ?? 0, sha256: hash.digest("hex"), bytes, ...(response.headers.location ? { location: response.headers.location } : {}) }));
        response.on("error", reject);
      },
    );
    req.on("timeout", () => req.destroy(new Error("It took longer than 10 seconds.")));
    req.on("error", reject);
    req.end();
  });
}

/** Fetches a source's link once, because a person pressed the button. Refuses addresses on private networks. */
export async function checkLink(db: DatabaseSync, id: string, index: unknown, by: string) {
  const row = getReceipt(db, id);
  if (!row) throw new Refused(404, "There's no receipt with that id.");
  const sources = isGap(row.doc.sources) ? [] : row.doc.sources;
  const source = typeof index === "number" ? sources[index] : undefined;
  if (!source?.url) throw new Refused(422, "That source has no web link to check.");
  let url = new URL(source.url);
  let fetched: Fetched | null = null;
  for (let hop = 0; hop < 4; hop += 1) {
    if (url.protocol !== "http:" && url.protocol !== "https:") throw new Refused(422, "Only http and https links can be checked.");
    const test = testHost();
    let address: string;
    let family: number;
    if (test && url.host === test) {
      address = "127.0.0.1";
      family = 4;
    } else {
      const found = await lookup(url.hostname, { all: true }).catch(() => []);
      if (!found.length) throw new Refused(422, `${url.hostname} couldn't be found. Nothing was fetched.`);
      if (found.some((entry) => isPrivateAddress(entry.address))) throw new Refused(422, `${url.hostname} is on a private network, so Inkfast won't fetch it. Nothing was fetched.`);
      ({ address, family } = found[0]);
    }
    fetched = await getOnce(url, address, family).catch((error: Error) => {
      throw new Refused(422, `${url.hostname} didn't answer: ${error.message} Nothing was kept.`);
    });
    if (fetched.status >= 300 && fetched.status < 400 && fetched.location) {
      url = new URL(fetched.location, url);
      continue;
    }
    break;
  }
  if (!fetched) throw new Refused(422, "That link didn't answer.");
  const at = nowOn(db);
  const checks = (db.prepare("SELECT detail FROM events WHERE receipt_id = ? AND type = 'link_checked' ORDER BY seq").all(id) as { detail: string }[])
    .map((event) => JSON.parse(event.detail) as LinkCheck)
    .filter((event) => event.source === index);
  const earlier = checks.at(-1);
  const ok = fetched.status >= 200 && fetched.status < 300 && fetched.sha256 !== null;
  logEvent(db, { receipt_id: id, at, actor: by, type: "link_checked", detail: { source: index, title: source.private ? null : source.title, status: fetched.status, sha256: fetched.sha256, bytes: fetched.bytes, at } });
  const words = !ok
    ? `${url.hostname} answered ${fetched.status}${fetched.sha256 === null ? ", with more than 5 MB" : ""}, so there's nothing to compare. Nothing on the receipt changed.`
    : !earlier
      ? `Fetched just now. This is the first check of this link, so the next check will say whether it changed.`
      : earlier.sha256 === fetched.sha256
        ? `Fetched just now. It's the same as when it was last checked, on ${earlier.at.slice(0, 10)}.`
        : `Fetched just now. It's different from when it was last checked, on ${earlier.at.slice(0, 10)}.`;
  const now = ok ? fetched.sha256 : GONE.includes(fetched.status) ? null : undefined;
  const noted = row.state === "stamped" && noteLinkChange(db, id, index as number, source, now, checks);
  return {
    words: noted ? `${words} It was signed before this, so the receipt now says a source changed after signing.` : words,
    status: fetched.status,
    changed: !!(ok && earlier && earlier.sha256 !== fetched.sha256),
    first: ok && !earlier,
  };
}

type LinkCheck = { source: number; status: number; sha256: string | null; at: string };

/** Answers that mean a page is gone, not that it's having a bad moment. */
const GONE = [404, 410];

/**
 * On signed work, a link that answers differently from what was last known gets the same dated note as a changed
 * file, chained onto the seal. What's known is the last such note, or else the last check that got a page. An error
 * that isn't "gone" says nothing either way, and a first check has nothing to compare with.
 */
function noteLinkChange(db: DatabaseSync, id: string, index: number, source: Source, now: string | null | undefined, checks: LinkCheck[]) {
  if (now === undefined) return false;
  const addenda = listAddenda(db, id);
  if (addenda.some((addendum) => addendum.field === "withdrawal")) return false;
  const last = addenda.filter((addendum) => addendum.field === "source_changed" && (addendum.value as SourceChange).source === index).at(-1);
  const page = checks.filter((check) => check.status >= 200 && check.status < 300 && check.sha256).at(-1);
  const known = last ? { sha: (last.value as SourceChange).now, at: last.at } : page ? { sha: page.sha256, at: page.at } : null;
  if (!known || known.sha === now) return false;
  addSourceChange(db, id, { source: index, title: source.title, now, private: source.private, link: { last_checked: known.at } } as SourceChange);
  return true;
}
