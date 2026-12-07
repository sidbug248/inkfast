import { isTest } from "@/lib/policies";
// What the screens read. Runs only on the server: client code gets plain props from here and can't
// reach a database or a sample file of its own.
import { existsSync, readFileSync } from "node:fs";
import { shareBase } from "./share";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { alertsFor } from "@/lib/alerts";
import { rescueReport, todayIn, type Decided } from "@/lib/rescue-plan";
import { belongsToWeek, weekOf, type Week } from "@/lib/week";
import type { FieldKey, NextStep, PlainEntry, Receipt, RescueFacts } from "@/lib/types";
import { isGap, isStep } from "@/lib/types";
import { publicDemo } from "@/lib/network";
import { databaseFor, demoDb, deskDb, type Dataset } from "./datasets";
import { activePreset, nowOn, readAll, readReceipt, replacementsOf, decisionsFor } from "./desk";
import { demoPath } from "./paths.mjs";
import { getReceipt, getRescue, getSetting, lastActivity, listEveryone, listPeople, listReceipts, listRescues } from "./records";

export type Company = { name: string; about?: string; time_zone: string };
export type Viewer = { name: string; role: string; short: string };

const companyOf = (db: DatabaseSync): Company => getSetting<Company>(db, "company") ?? { name: "Your company", time_zone: process.env.TZ || Intl.DateTimeFormat().resolvedOptions().timeZone };

/** Which desk the screens show. Your own, unless you've asked to look around Larkmoor. */
export const viewing = (): Dataset => (publicDemo() ? "demo" : (getSetting<Dataset>(deskDb(), "viewing") ?? "desk"));

export function deskContext() {
  const dataset = viewing();
  const db = databaseFor(dataset);
  const company = companyOf(db);
  return {
    dataset,
    db,
    company,
    companySet: getSetting(db, "company") !== undefined,
    sample: dataset === "demo",
    now: nowOn(db),
    preset: activePreset(db),
    people: listPeople(db),
    viewer: getSetting<Viewer>(db, "viewer"),
  };
}

export function homeFacts() {
  const { db, company, now, sample, preset, people } = deskContext();
  const week = getSetting<Week>(db, "week") ?? weekOf(now, company.time_zone);
  const everything = readAll(db);
  const receipts = everything.filter((r) => belongsToWeek(r, week, company.time_zone));
  const alerts = alertsFor(everything.filter((receipt) => !isTest(receipt)), lastActivity(db), now, preset, company.time_zone);
  // An approved exception that ran out stays in sight until someone renews it, however long ago the work was signed.
  const lapsedEarlier = everything
    .filter((r) => r.provenance !== "rebuilt" && !receipts.includes(r) && (alerts[r.id] ?? []).some((alert) => alert.kind === "lapsed"))
    .map((r) => ({ id: r.id, title: r.work.title }));
  return { company, sample, week, receipts, lapsedEarlier, nothingYet: everything.filter((r) => r.provenance === "live").length === 0, rebuilt: everything.filter((r) => r.provenance === "rebuilt").length, alerts, preset, signers: people.map((p) => ({ name: p.name, can_sign: p.can_sign })) };
}

export const plainFor = (db: DatabaseSync, id: string) => getSetting<Record<string, PlainEntry>>(db, "plain")?.[id];

let labels: Record<FieldKey, string> | undefined;
export function plainLabels() {
  labels ??= JSON.parse(readFileSync(join(process.cwd(), "data", "plain-language.json"), "utf8")).labels as Record<FieldKey, string>;
  return labels;
}

/** When a rebuilt receipt comes from an earlier time its pilot was brought in: who brought it in again, and when. */
const replacedAt = (pilot: { receipts: string[]; again?: { at: string; by: string; receipts: string[] }[] }, id: string) => {
  if (pilot.receipts.includes(id)) return undefined;
  const entry = pilot.again?.find((earlier) => earlier.receipts.includes(id));
  return entry ? { at: entry.at, by: entry.by } : undefined;
};

export function receiptFacts(id: string) {
  const context = deskContext();
  const receipt = readReceipt(context.db, id);
  if (!receipt) return null;
  const waiting = readAll(context.db)
    .filter((r) => r.status === "waiting" && r.id !== id)
    .map((r) => ({ id: r.id, title: r.work.title }));
  const suggestion = getSetting<Record<string, NextStep>>(context.db, "suggested_next")?.[id];
  const pilot = receipt.rebuilt?.rescue ? getRescue(context.db, receipt.rebuilt.rescue)?.doc : undefined;
  const rescue = pilot ? { id: pilot.id, name: pilot.pilot.name, by: pilot.brought_in_by, at: pilot.created_at, ...(pilot.log ? { log: pilot.log.sha256 } : {}), ...(pilot.set_aside ? { aside: pilot.set_aside } : {}), ...(replacedAt(pilot, receipt.id) ? { replaced: replacedAt(pilot, receipt.id)! } : {}) } : undefined;
  const old = receipt.work.replaces ? readReceipt(context.db, receipt.work.replaces) : undefined;
  const replaces = old ? { id: old.id, title: old.work.title } : undefined;
  const replacedBy = receipt.withdrawn ? replacementsOf(context.db, id).map((r) => ({ id: r.id, title: r.work.title, signed: r.status === "stamped" })) : [];
  return { ...context, today: todayIn(context.now, context.company.time_zone), rescue, replaces, replacedBy, receipt, shareUrl: shareBase(), alerts: alertsFor([receipt], lastActivity(context.db), context.now, context.preset, context.company.time_zone)[id] ?? [], version: getReceipt(context.db, id)?.version ?? 0, waiting, suggestion, plain: plainFor(context.db, id) };
}

export function policyFacts() {
  const { db, preset } = deskContext();
  const open = readAll(db)
    .filter((r) => r.provenance === "live" && r.status !== "stamped" && r.status !== "withdrawn")
    .map((r) => ({ id: r.id, title: r.work.title, kind: r.work.kind, ...(r.work.filed_by?.suggested_risk ? { stated: { agent: r.work.filed_by.agent, suggested_risk: r.work.filed_by.suggested_risk } } : {}) }));
  return { activeId: preset.id, open };
}

export function rescueFacts() {
  const { db, preset, sample } = deskContext();
  if (!sample) return null;
  const rescue = getSetting<RescueFacts>(db, "rescue");
  if (!rescue) return null;
  return { rescue, preset, receipts: readAll(db).filter((r) => r.provenance === "rebuilt") };
}

/** People marked as no longer here, with what each still owns, so someone can hand it on. Nothing is reassigned for them. */
export function peopleWhoLeft() {
  const { db } = deskContext();
  const open = listReceipts(db).filter((row) => row.state === "open" && row.doc.provenance === "live");
  const rescues = listRescues(db).filter((row) => row.state !== "set_aside");
  return listEveryone(db)
    .filter((person) => person.left_at)
    .map((person) => ({
      name: person.name,
      role: person.role,
      left_at: person.left_at!,
      open_work: open.filter((row) => (row.doc.next as { owner?: string } | null)?.owner === person.name).length,
      rescue_weeks: rescues.reduce((sum, row) => sum + (row.doc.owners ?? []).filter((owner) => owner === person.name).length + (!row.doc.started && row.doc.pilot.lead === person.name ? 1 : 0), 0),
    }));
}

/** The pilots brought in on your own desk, leaving out any set aside. Larkmoor has none: its rescue is hand-written. */
export function deskRescues() {
  const context = deskContext();
  if (context.sample) return null;
  const all = listRescues(context.db);
  // Set aside isn't deleted. They come back as a short list, so the screen can keep them in sight.
  const aside = all.filter((row) => row.state === "set_aside" && row.doc.set_aside).map((row) => ({ id: row.doc.id, name: row.doc.pilot.name, ...row.doc.set_aside! }));
  return { ...context, rescues: all.filter((row) => row.state !== "set_aside"), aside };
}

/** One pilot on your own desk, with its rebuilt receipts read through policy as of now. */
export function rescueOnDesk(id: string) {
  const context = deskContext();
  if (context.sample) return null;
  const row = getRescue(context.db, id);
  if (!row) return null;
  const receipts = row.doc.receipts.map((receiptId) => readReceipt(context.db, receiptId)).filter((r): r is Receipt => !!r);
  const { signed, open, withdrawn } = decisionsFor(context.db, id);
  const decided: Decided = {
    ...(signed
      ? {
          signed: {
            id: signed.id,
            choice: signed.work.decision ?? null,
            why: signed.outcome && !isGap(signed.outcome) ? (signed.outcome.summary ?? "") : "",
            by: signed.approved_by && !isGap(signed.approved_by) ? signed.approved_by.name : "A named approver",
            at: signed.stamp?.stamped_at ?? signed.created_at,
            next: isStep(signed.next) ? { action: signed.next.action, owner: signed.next.owner, ...(signed.next.by ? { by: signed.next.by } : {}) } : null,
          },
        }
      : {}),
    ...(open ? { open: { id: open.id, by: open.work.made_by?.name ?? "Someone" } } : {}),
    ...(withdrawn?.withdrawn
      ? { withdrawn: { id: withdrawn.id, choice: withdrawn.work.decision ?? null, signed_at: withdrawn.stamp?.stamped_at ?? withdrawn.created_at, by: withdrawn.withdrawn.by, at: withdrawn.withdrawn.at, reason: withdrawn.withdrawn.reason } }
      : {}),
  };
  // The receipts rebuilt each earlier time this pilot was brought in. They're kept, so the report can lead to them.
  const earlier = (row.doc.again ?? []).map((time) => ({
    at: time.at,
    by: time.by,
    receipts: time.receipts.flatMap((receiptId) => {
      const old = readReceipt(context.db, receiptId);
      return old ? [{ id: old.id, title: old.work.title }] : [];
    }),
  }));
  return { ...context, rescue: row.doc, state: row.state, version: row.version, receipts, earlier, report: rescueReport(row.doc, receipts, context.preset, context.now, context.company.time_zone, decided) };
}

/**
 * What a verify link can find. Your desk first, then Larkmoor only if it has been loaded. Rebuilt pilot
 * receipts have no verify page. This returns the whole receipt, so callers must redact before rendering.
 */
export function findForVerify(id: string): { db: DatabaseSync; receipt: Receipt; company: Company; sample: boolean; plain?: PlainEntry } | null {
  // The public sample has no real desk to look in, and its first visitor may arrive on a verify link.
  if (!publicDemo()) {
    const fromDesk = readReceipt(deskDb(), id);
    if (fromDesk) return fromDesk.provenance === "rebuilt" ? null : { db: deskDb(), receipt: fromDesk, company: companyOf(deskDb()), sample: false };
    if (!existsSync(demoPath())) return null;
  }
  const db = demoDb();
  const fromDemo = readReceipt(db, id);
  if (!fromDemo || fromDemo.provenance === "rebuilt") return null;
  return { db, receipt: fromDemo, company: companyOf(db), sample: true, plain: plainFor(db, id) };
}
