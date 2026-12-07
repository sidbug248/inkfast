"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { useWho } from "@/lib/use-who";
import { deskPost } from "@/lib/desk-api";
import { moneyFromCents as dollars } from "@/lib/format";
import { levelFor, NOT_SURE } from "@/lib/policy";
import { classify, FILE_GROUPS, groupOf, logFromFiles, logTotal, templateCsv, type BroughtFile, type FileGroup, type Read } from "@/lib/rescue-import";
import type { Preset } from "@/lib/types";
import { GapShape, TierMark } from "./Marks";

type Person = { name: string; role: string | null; can_sign: boolean };
type Kind = { id: string; label: string };
type Sheet = { name: string; folder: string; sha256: string; size: number; as: "log" | "spend" | "file"; rows: number; looks_like: string };
type Chosen = { key: string; file: File; name: string; folder: string; size: number; media_type?: string; sha256: string; group: FileGroup; csv?: { base64: string; as: "log" | "spend" | "file"; rows: number } };
type Review = { sheets: Sheet[]; files: BroughtFile[]; read: Read };

/** The fingerprint is taken here, in the browser. A file's contents never leave this computer for it. */
const MAX_HASH_BYTES = 512 * 1024 * 1024;
const MAX_CSV_BYTES = 20 * 1024 * 1024;

async function fingerprint(file: File) {
  const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function asBase64(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error);
    reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
    reader.readAsDataURL(file);
  });
}

/** Everything inside a dropped folder, with the path each file sat at. */
async function filesFromDrop(items: DataTransferItemList): Promise<{ file: File; path: string }[]> {
  const walk = async (entry: FileSystemEntry): Promise<{ file: File; path: string }[]> => {
    if (entry.isFile) {
      const file = await new Promise<File>((resolve, reject) => (entry as FileSystemFileEntry).file(resolve, reject));
      return [{ file, path: entry.fullPath.replace(/^\//, "") }];
    }
    if (!entry.isDirectory) return [];
    const reader = (entry as FileSystemDirectoryEntry).createReader();
    const all: FileSystemEntry[] = [];
    for (;;) {
      const batch = await new Promise<FileSystemEntry[]>((resolve, reject) => reader.readEntries(resolve, reject));
      if (!batch.length) break;
      all.push(...batch);
    }
    return (await Promise.all(all.map(walk))).flat();
  };
  const entries = [...items].map((item) => item.webkitGetAsEntry()).filter((entry): entry is FileSystemEntry => !!entry);
  return (await Promise.all(entries.map(walk))).flat();
}

const sizeWords = (bytes: number) => (bytes < 1024 ? `${bytes} bytes` : bytes < 1048576 ? `${Math.round(bytes / 1024)} KB` : `${(bytes / 1048576).toFixed(1)} MB`);
const plural = (n: number, one: string, many: string) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const day = (date: string) => `${MONTHS[Number(date.slice(5, 7)) - 1]} ${Number(date.slice(8, 10))}, ${date.slice(0, 4)}`;

function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Saves the pilot log template: the columns, and one example row that's skipped if it comes back unchanged. */
export function TemplateButton({ className = "button" }: { className?: string }) {
  return (
    <button type="button" className={className} onClick={() => download("pilot-log-template.csv", templateCsv())}>
      Get the pilot log template
    </button>
  );
}

function FieldError({ id, message }: { id: string; message?: string }) {
  if (!message) return null;
  return (
    <p id={id} className="field-error">
      {message}
    </p>
  );
}

const describedBy = (id: string, message?: string) => (message ? { "aria-invalid": true as const, "aria-describedby": id } : {});

const groupWords = (counts: Partial<Record<FileGroup, number>>) =>
  FILE_GROUPS.filter((group) => counts[group.id])
    .map((group) => plural(counts[group.id]!, group.one, group.many))
    .join(", ");

/** A pilot that's being brought in again: the same rescue, with what step 1 was told last time. */
export type Again = { id: string; name: string; purpose?: string; team?: string; lead: string; budget?: number };

export function RescueImport({ people, kinds, preset, again }: { people: Person[]; kinds: Kind[]; preset: Preset; again?: Again }) {
  const router = useRouter();
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [name, setName] = useState(again?.name ?? "");
  const [purpose, setPurpose] = useState(again?.purpose ?? "");
  const [team, setTeam] = useState(again?.team ?? "");
  const [lead, setLead] = useState(again && people.some((person) => person.name === again.lead) ? again.lead : (people[0]?.name ?? ""));
  const [budget, setBudget] = useState(again?.budget !== undefined ? String(again.budget) : "");
  // Who is bringing it in: the last person picked on this computer, or else the pilot's lead.
  const [by, setBy] = useWho(people.map((person) => person.name), lead);
  const [chosen, setChosen] = useState<Chosen[]>([]);
  const [reading, setReading] = useState(false);
  const [refusedNote, setRefusedNote] = useState("");
  const [over, setOver] = useState(false);
  const [review, setReview] = useState<Review | null>(null);
  const [dateOrder, setDateOrder] = useState<"mdy" | "dmy" | "">("");
  const [kindChoices, setKindChoices] = useState<Record<string, string>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const summary = useRef<HTMLDivElement>(null);
  const first = useRef(true);
  // Focus jumps to a problem only when a step was just refused, never while someone is typing the fix.
  const justRefused = useRef(false);
  const refuse = (found: Record<string, string>) => {
    justRefused.current = true;
    setErrors(found);
  };
  /** A message about a box goes away the moment that box changes, so a fixed problem never looks unfixed. */
  const clear = (field: string) =>
    setErrors((found) => {
      if (!(field in found)) return found;
      const { [field]: _fixed, form: _summary, ...rest } = found;
      return Object.keys(rest).length ? { ...rest, form: "A few things need another look." } : {};
    });

  // Each step is its own question, so focus lands on it, the way a new page would.
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    heading.current?.focus();
  }, [step]);

  useEffect(() => {
    if (!Object.keys(errors).length || !justRefused.current) return;
    justRefused.current = false;
    (document.querySelector<HTMLElement>('.rescue-import [aria-invalid="true"]') ?? summary.current)?.focus();
  }, [errors]);

  const pilot = { name, purpose, team, lead, budget };

  const add = async (incoming: { file: File; path: string }[]) => {
    if (!incoming.length) return;
    setReading(true);
    setErrors({});
    const added: Chosen[] = [];
    const refused: string[] = [];
    for (const { file, path } of incoming) {
      const parts = path.split("/");
      parts.pop();
      const folder = parts.join("/");
      if (file.size > MAX_HASH_BYTES) {
        refused.push(`${file.name} is over 512 MB, too big to fingerprint in your browser. Leave it out, and name it in the log.`);
        continue;
      }
      const sha256 = await fingerprint(file);
      const isCsv = /\.(csv|tsv)$/i.test(file.name) && file.size <= MAX_CSV_BYTES;
      let csv: Chosen["csv"];
      if (isCsv) {
        const seen = classify(await file.text());
        csv = { base64: await asBase64(file), as: seen.as, rows: seen.rows };
      }
      added.push({ key: `${folder}/${file.name}`, file, name: file.name, folder, size: file.size, media_type: file.type || undefined, sha256, group: csv?.as === "log" ? "log" : csv?.as === "spend" ? "spend" : groupOf(file.name, folder), csv });
    }
    setChosen((now) => {
      const byKey = new Map(now.map((item) => [item.key, item]));
      for (const item of added) byKey.set(item.key, item);
      // One log and one spend sheet. A second one that looks the same starts as just a file.
      let log = false;
      let spend = false;
      return [...byKey.values()].map((item) => {
        if (!item.csv) return item;
        let as = item.csv.as;
        if (as === "log") {
          if (log) as = "file";
          log = true;
        } else if (as === "spend") {
          if (spend) as = "file";
          spend = true;
        }
        return as === item.csv.as ? item : { ...item, csv: { ...item.csv, as }, group: groupOf(item.name, item.folder) };
      });
    });
    setReading(false);
    setRefusedNote(refused.join(" "));
  };

  const fromInput = (list: FileList | null) => {
    const files = [...(list ?? [])];
    void add(files.map((file) => ({ file, path: (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name })));
  };

  const readAs = (key: string, as: "log" | "spend" | "file") =>
    setChosen((now) =>
      now.map((item) => {
        if (item.key === key) return { ...item, csv: { ...item.csv!, as }, group: as === "log" ? "log" : as === "spend" ? "spend" : groupOf(item.name, item.folder) };
        // Choosing a new log or spend sheet makes the old one just a file.
        if (as !== "file" && item.csv?.as === as) return { ...item, csv: { ...item.csv, as: "file" }, group: groupOf(item.name, item.folder) };
        return item;
      }),
    );

  const setGroup = (key: string, group: FileGroup) => setChosen((now) => now.map((item) => (item.key === key ? { ...item, group } : item)));

  type Answers = { date_order?: "mdy" | "dmy"; kinds: Record<string, string> };
  const body = (answers: Answers = { date_order: dateOrder || undefined, kinds: kindChoices }) => ({
    pilot,
    by,
    files: chosen.filter((item) => !item.csv).map((item) => ({ name: item.name, folder: item.folder, size: item.size, sha256: item.sha256, group: item.group, ...(item.media_type ? { media_type: item.media_type } : {}) })),
    csvs: chosen.filter((item) => item.csv).map((item) => ({ name: item.name, folder: item.folder, base64: item.csv!.base64, read_as: item.csv!.as })),
    answers,
    ...(again ? { again: again.id } : {}),
  });

  const fail = (reply: { error: string; fields: Record<string, string> }) => refuse({ ...reply.fields, form: reply.error });

  const toStep2 = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    const reply = await deskPost<Review>("/api/desk/rescues/review", { pilot, by: lead, files: [], csvs: [] });
    setBusy(false);
    if (!reply.ok) return fail(reply);
    setErrors({});
    setStep(2);
  };

  const toStep3 = async (answers?: { date_order?: "mdy" | "dmy"; kinds: Record<string, string> }) => {
    if (busy) return;
    if (!chosen.length) {
      refuse({ files: "Choose what the pilot left behind first: its folder, its log, or its spend sheet." });
      return;
    }
    setBusy(true);
    const reply = await deskPost<Review>("/api/desk/rescues/review", body(answers));
    setBusy(false);
    if (!reply.ok) return fail(reply);
    if (reply.data.read.refused) {
      refuse({ form: reply.data.read.refused });
      return;
    }
    setErrors({});
    setReview(reply.data);
    setStep(3);
  };

  const rereview = async (answers: { date_order?: "mdy" | "dmy"; kinds: Record<string, string> }) => {
    const reply = await deskPost<Review>("/api/desk/rescues/review", body(answers));
    if (reply.ok) setReview(reply.data);
  };

  const rebuild = async () => {
    if (busy) return;
    setBusy(true);
    const reply = await deskPost<{ rescue: { id: string } }>("/api/desk/rescues", body());
    setBusy(false);
    if (!reply.ok) return fail(reply);
    router.push(`/rescue/${reply.data.rescue.id}`);
    router.refresh();
  };

  const problems = Object.entries(errors).filter(([field]) => field !== "form");
  const errorBox = Object.keys(errors).length > 0 && (
    <div className="error-summary" role="alert" tabIndex={-1} ref={summary} data-testid="form-error">
      <p className="field-main">{problems.length === 0 ? errors.form : problems.length === 1 ? "One thing needs another look." : `${problems.length} things need another look.`} Nothing was kept.</p>
      {problems.length > 0 && (
        <ul>
          {problems.map(([field, message]) => (
            <li key={field}>{message}</li>
          ))}
        </ul>
      )}
    </div>
  );

  const stepHead = (n: number, question: string) => (
    <div className="receipt-head">
      <p className="receipt-meta">Pilot rescue. Step {n} of 3.</p>
      <h1 className="form-title rescue-step-title" tabIndex={-1} ref={heading}>
        {question}
      </h1>
    </div>
  );

  const nothingKept = (
    <aside className="rail">
      <p className="rail-label">Nothing is kept yet</p>
      <p>Nothing goes on your desk until the last step. You can go back from any step.</p>
    </aside>
  );

  if (step === 1) {
    return (
      <form className="rescue-import receipt-form" onSubmit={toStep2} noValidate>
        <section className="paper">
          {stepHead(1, again ? "Bringing this pilot in again?" : "Which pilot are you rescuing?")}
          {again && (
            <p className="field-note" data-testid="again-note">
              This updates the same rescue. Its start date and week owners stay, and the receipts rebuilt last time are kept. Check what was said about the pilot, and change anything that was wrong.
            </p>
          )}
          <div className="form-stack">
            <div className="field-group">
              <label htmlFor="p-name">What was it called?</label>
              <input id="p-name" className="input input--title" value={name} maxLength={120} onChange={(e) => {
                  setName(e.target.value);
                  clear("name");
                }} {...describedBy("p-name-error", errors.name)} />
              <FieldError id="p-name-error" message={errors.name} />
            </div>
            <div className="field-group">
              <label htmlFor="p-purpose">
                What was it for? One line. <span className="muted">Optional</span>
              </label>
              <textarea id="p-purpose" className="input" rows={3} maxLength={300} value={purpose} onChange={(e) => {
                  setPurpose(e.target.value);
                  clear("purpose");
                }} {...describedBy("p-purpose-error", errors.purpose)} />
              <FieldError id="p-purpose-error" message={errors.purpose} />
            </div>
            <div className="field-group">
              <label htmlFor="p-team">
                Which team ran it? <span className="muted">Optional</span>
              </label>
              <input id="p-team" className="input" maxLength={80} value={team} onChange={(e) => {
                  setTeam(e.target.value);
                  clear("team");
                }} {...describedBy("p-team-error", errors.team)} />
              <FieldError id="p-team-error" message={errors.team} />
            </div>
            <div className="field-group">
              <label htmlFor="p-lead">Who is leading the rescue?</label>
              <select id="p-lead" className="input" value={lead} onChange={(e) => {
                  setLead(e.target.value);
                  clear("lead");
                }} aria-describedby={errors.lead ? "p-lead-error p-lead-note" : "p-lead-note"} aria-invalid={errors.lead ? true : undefined}>
                {people.map((person) => (
                  <option key={person.name} value={person.name}>
                    {person.name}
                  </option>
                ))}
              </select>
              <p id="p-lead-note" className="field-note">
                They own week 1. You can give later weeks to someone else.
              </p>
              <FieldError id="p-lead-error" message={errors.lead} />
            </div>
            <div className="field-group">
              <label htmlFor="p-budget">
                What was its budget, in dollars? <span className="muted">Leave blank if nobody set one.</span>
              </label>
              <input id="p-budget" className="input input--money" inputMode="decimal" value={budget} onChange={(e) => {
                  setBudget(e.target.value);
                  clear("budget");
                }} {...describedBy("p-budget-error", errors.budget)} />
              <FieldError id="p-budget-error" message={errors.budget} />
            </div>
            {errorBox}
            <div className="action-row">
              <button type="submit" className="button button--primary" disabled={busy}>
                Next: what it left behind
              </button>
              <Link className="text-button" href={again ? `/rescue/${again.id}` : "/rescue"}>
                Cancel
              </Link>
            </div>
          </div>
        </section>
        {nothingKept}
      </form>
    );
  }

  if (step === 2) {
    const files = chosen.filter((item) => !item.csv || item.csv.as === "file");
    const counts: Partial<Record<FileGroup, number>> = {};
    for (const item of files) counts[item.group] = (counts[item.group] ?? 0) + 1;
    const hasLog = chosen.some((item) => item.csv?.as === "log");
    const hasSpend = chosen.some((item) => item.csv?.as === "spend");
    const asBrought: BroughtFile[] = chosen.map((item) => ({ name: item.name, folder: item.folder, size: item.size, sha256: item.sha256, group: item.group }));
    return (
      <div className="rescue-import receipt-form">
        <section className="paper">
          {stepHead(2, "What did the pilot leave behind?")}
          <div className="form-stack">
            <div
              className="form-drop"
              data-over={over}
              onDragOver={(event) => {
                event.preventDefault();
                setOver(true);
              }}
              onDragLeave={() => setOver(false)}
              onDrop={(event) => {
                event.preventDefault();
                setOver(false);
                void filesFromDrop(event.dataTransfer.items).then(add);
              }}
            >
              <p className="field-main">Drop the pilot&apos;s folder here, or choose what to bring in.</p>
              <div className="action-row">
                <label className="button file-button">
                  Choose a folder
                  <input type="file" className="sr-only" data-testid="pilot-folder" multiple {...({ webkitdirectory: "" } as Record<string, string>)} onChange={(e) => fromInput(e.target.files)} {...describedBy("p-files-error", errors.files)} />
                </label>
                <label className="button file-button">
                  Choose files
                  <input type="file" className="sr-only" data-testid="pilot-files" multiple onChange={(e) => fromInput(e.target.files)} />
                </label>
              </div>
              <p className="field-note" role="status" data-testid="read-note">
                {reading
                  ? "Reading on this computer."
                  : chosen.length
                    ? `Read ${plural(chosen.length, "file", "files")} on this computer. Nothing has been sent anywhere.${refusedNote ? ` ${refusedNote}` : ""}`
                    : refusedNote || "Nothing has been read yet. Nothing leaves this computer."}
              </p>
              <FieldError id="p-files-error" message={errors.files} />
            </div>
            <p className="field-note">
              <span className="field-main">Spreadsheet not a CSV yet?</span> In Excel, choose File, Save As, then CSV UTF-8. In Google Sheets, choose File, Download, then Comma-separated values.
            </p>
            {chosen
              .filter((item) => item.csv)
              .map((item) => (
                <div className="form-row" key={item.key}>
                  <p className="field-main">{item.name}</p>
                  <div className="field-group field-group--small">
                    <label htmlFor={`as-${item.key}`}>Read as</label>
                    <select id={`as-${item.key}`} className="input" value={item.csv!.as} onChange={(e) => readAs(item.key, e.target.value as "log" | "spend" | "file")}>
                      <option value="log">The pilot log{item.csv!.as === "log" ? `: ${plural(item.csv!.rows, "row of work", "rows of work")}` : ""}</option>
                      <option value="spend">Spend{item.csv!.as === "spend" ? `: ${plural(item.csv!.rows, "line", "lines")}` : ""}</option>
                      <option value="file">Just a file</option>
                    </select>
                  </div>
                </div>
              ))}
            {files.length > 0 && (
              <div className="form-row">
                <p>
                  <span className="field-main">{plural(files.length, "other file", "other files")}.</span> {groupWords(counts)}. You can change where each belongs on the next step.
                </p>
              </div>
            )}
            {chosen.length > 0 && !reading && !(hasLog && hasSpend) && (
              <p className="field-note" data-testid="not-found">
                <span className="field-main">{!hasLog && !hasSpend ? "No pilot log or spend sheet among these files." : !hasLog ? "No pilot log among these files." : "No spend sheet among these files."}</span>{" "}
                {!hasLog ? "You can carry on without a log, and the report will say there's no record of the work. Or start one with the button \"Start a log from these files\"." : "You can carry on without one. The report will use what the pilot log says each piece cost."}
              </p>
            )}
            {errorBox}
            <div className="action-row">
              <button type="button" className="button button--primary" disabled={busy || reading} onClick={() => void toStep3()}>
                Next: check what was read
              </button>
              <button type="button" className="text-button" onClick={() => setStep(1)}>
                Back
              </button>
            </div>
          </div>
        </section>
        <aside className="rail">
          <p className="rail-label">{hasLog ? "About the pilot log" : "No pilot log?"}</p>
          <p>A log is one row per piece of work: when, what, which tool, who, sources, checks, cost, outcome and what&apos;s next. Blank cells are fine.</p>
          <p className="rail-actions">
            <TemplateButton />
            <button type="button" className="button" disabled={!chosen.some((item) => item.group === "output")} onClick={() => download("pilot-log.csv", logFromFiles(asBrought))}>
              Start a log from these files
            </button>
          </p>
          <p className="field-note">&quot;Start a log from these files&quot; saves a CSV with one row per output, its file already named. Fill in what you know in your spreadsheet, save it, and bring it back here.{!chosen.some((item) => item.group === "output") ? (chosen.length ? " It's off for now, because none of these files is in an outputs folder." : " It's off until you choose the pilot's files.") : ""}</p>
        </aside>
      </div>
    );
  }

  // Step 3: everything read, before anything is kept.
  const { read, files } = review!;
  const total = logTotal(read.pieces);
  // Counted from what you chose just now, so a file moved to another group counts there straight away.
  const counts: Partial<Record<FileGroup, number>> = {};
  for (const item of chosen) {
    const group: FileGroup = item.csv?.as === "log" ? "log" : item.csv?.as === "spend" ? "spend" : item.group;
    counts[group] = (counts[group] ?? 0) + 1;
  }
  const named = new Set(read.pieces.flatMap((piece) => [...piece.files, ...(Array.isArray(piece.sources) ? piece.sources.flatMap((s) => (s.file ? [s.file] : [])) : [])].map((file) => file.sha256)));
  const spendPdfs = files.filter((file) => file.group === "spend" && !/\.csv$/i.test(file.name));
  const logProblems = read.problems.filter((p) => p.file === read.log?.name);
  const spendProblems = read.problems.filter((p) => p.file === read.spend?.name);
  const logSkipped = read.skipped.filter((p) => p.file === read.log?.name);
  const spendSkipped = read.skipped.filter((p) => p.file === read.spend?.name);
  const noKind = read.pieces.filter((piece) => !piece.word).length;
  // Every date read, earliest and latest, to show what an answer to the date question does.
  const allDates = [...read.pieces.map((piece) => piece.date), read.spend?.first, read.spend?.last].filter((date): date is string => !!date).sort();
  const spans = allDates.length ? [allDates[0], allDates[allDates.length - 1]] : null;
  const answerLine = [read.log ? plural(read.pieces.length, "piece of work", "pieces of work") : "No pilot log", read.spend ? `${spendPdfs.length ? "at least " : ""}${dollars(read.spend.cents)} of spend` : "no spend sheet", plural(files.length, "file", "files")].join(", ");
  const changeKind = (word: string, choice: string) => {
    const next = { ...kindChoices, [word]: choice };
    setKindChoices(next);
    void rereview({ date_order: dateOrder || undefined, kinds: next });
  };
  const changeOrder = (order: "mdy" | "dmy") => {
    setDateOrder(order);
    void rereview({ date_order: order, kinds: kindChoices });
  };
  const kindLabel = (id: string) => (id === NOT_SURE ? "Not sure yet" : (kinds.find((kind) => kind.id === id)?.label ?? id));

  return (
    <div className="rescue-import rescue-review">
      <section className="home-verdict" aria-labelledby="review-question">
        <div>
          <p className="receipt-meta">Pilot rescue. Step 3 of 3.</p>
          <h1 id="review-question" className="question rescue-step-title" tabIndex={-1} ref={heading}>
            Is this what the pilot left behind?
          </h1>
          <p className="answer answer--long" data-testid="review-answer">
            {answerLine}.
          </p>
        </div>
        <p className="home-detail">{again ? "Nothing on your desk has changed yet." : "Nothing from this pilot is on your desk yet."}</p>
        {read.date_question && (
          <div className="date-question">
            <fieldset className="choice-list" data-testid="date-question">
              <legend>
                Your dates could be month first or day first. Is {read.date_question.example} {read.date_question.mdy.replace(/, \d{4}$/, "")} or {read.date_question.dmy.replace(/, \d{4}$/, "")}?
              </legend>
              <label className="choice">
                <input type="radio" name="date-order" checked={dateOrder === "mdy"} onChange={() => changeOrder("mdy")} />
                <span>
                  <span className="field-main">{read.date_question.mdy.replace(/, \d{4}$/, "")}.</span> <span className="field-note">Month first, as in the US.</span>
                </span>
              </label>
              <label className="choice">
                <input type="radio" name="date-order" checked={dateOrder === "dmy"} onChange={() => changeOrder("dmy")} />
                <span>
                  <span className="field-main">{read.date_question.dmy.replace(/, \d{4}$/, "")}.</span> <span className="field-note">Day first.</span>
                </span>
              </label>
            </fieldset>
            {dateOrder && spans && (
              <p className="field-note" role="status" data-testid="date-effect">
                Read that way, the pilot&apos;s dates run from {day(spans[0])} to {day(spans[1])}.
              </p>
            )}
            {!dateOrder && <p className="field-main">Answer this to rebuild the trail.</p>}
          </div>
        )}
        <div className="field-group">
          <label htmlFor="p-by">Who is bringing this in?</label>
          <select id="p-by" className="input" value={by} onChange={(e) => {
                  setBy(e.target.value);
                  clear("by");
                }} {...describedBy("p-by-error", errors.by)}>
            {people.map((person) => (
              <option key={person.name} value={person.name}>
                {person.name}
              </option>
            ))}
          </select>
          <FieldError id="p-by-error" message={errors.by} />
        </div>
        {errorBox}
        <div className="action-row">
          <button type="button" className="button button--primary" disabled={busy || (!!read.date_question && !dateOrder)} onClick={() => void rebuild()}>
            {read.log ? "Rebuild the trail" : "Bring in these files"}
          </button>
          <button type="button" className="button" onClick={() => setStep(2)}>
            Back to the files
          </button>
        </div>
        <p className="field-note">
          {read.log
            ? "Rebuilding keeps the log and the spend sheet as they are, and a fingerprint of every other file."
            : `With no pilot log there's no trail to rebuild yet. This keeps ${read.spend ? "the spend sheet as it is, and " : ""}a fingerprint of every file, and the report says what to do first.`}
        </p>
      </section>

      <div className="form-stack setup-side">
        {read.log ? (
          <section className="paper" aria-labelledby="log-title">
            <h2 id="log-title" className="paper-title">
              From the pilot log
            </h2>
            <p className="field-note">
              {read.log.name}. {plural(read.pieces.length, "row", "rows")} read.
            </p>
            <div className="table-scroll">
              <table className="rule-table">
                <caption>Your columns, and where they go</caption>
                <thead>
                  <tr>
                    <th scope="col">Your column</th>
                    <th scope="col">Becomes</th>
                  </tr>
                </thead>
                <tbody>
                  {read.log.mapping.used.map((entry) => (
                    <tr key={entry.column}>
                      <th scope="row">{entry.column}</th>
                      <td>{entry.becomes}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {read.log.mapping.unused.length > 0 && (
              <>
                <h3 className="rescue-sub">Not used</h3>
                <ul className="line-list">
                  {read.log.mapping.unused.map((entry) => (
                    <li key={entry.column}>
                      <GapShape />
                      <span>
                        <span className="field-main">{entry.column}.</span> {entry.why}
                      </span>
                    </li>
                  ))}
                </ul>
              </>
            )}
            {(logProblems.length > 0 || logSkipped.length > 0) && (
              <>
                <h3 className="rescue-sub">{logProblems.length === 0 ? "Rows skipped" : logSkipped.length === 0 ? "Cells Inkfast couldn't read" : "Cells Inkfast couldn't read, and rows it skipped"}</h3>
                <ul className="line-list">
                  {[...logProblems, ...logSkipped]
                    .sort((a, b) => a.line - b.line)
                    .map((problem, index) => (
                      <li key={`${problem.line}-${index}`}>
                        <GapShape />
                        <span>
                          Row {problem.line}: {problem.text}
                        </span>
                      </li>
                    ))}
                </ul>
              </>
            )}
          </section>
        ) : (
          <section className="paper" aria-labelledby="log-title">
            <h2 id="log-title" className="paper-title">
              No pilot log
            </h2>
            <p>The report will say there&apos;s no record of what the pilot made. To add one, go back to the files. You can bring in a log there, or press Start a log from these files.</p>
          </section>
        )}

        {read.log && read.log.kinds.length > 0 && (
          <section className="paper" aria-labelledby="kinds-title">
            <h2 id="kinds-title" className="paper-title">
              Kinds of work
            </h2>
            <p className="field-note">
              The log uses {plural(read.log.kinds.length, "name", "names")} for the kind of work. Pick what each one really was. The kind decides how much checking the work needs under your {preset.name} policy, shown as the risk tier in the last column. Each choice is written on the receipts it touches, with your name.
            </p>
            <p className="field-note narrow-hint">On a narrow screen, swipe this table sideways to see the risk tier.</p>
            <div className="table-scroll">
              <table className="rule-table kinds-table">
                <caption>The log&apos;s words, and what they count as</caption>
                <thead>
                  <tr>
                    <th scope="col">The log says</th>
                    <th scope="col">Rows</th>
                    <th scope="col">Counts as</th>
                    <th scope="col">Risk tier</th>
                  </tr>
                </thead>
                <tbody>
                  {read.log.kinds.map((row, index) => (
                    <tr key={row.word}>
                      <th scope="row">{row.word}</th>
                      <td>{row.rows}</td>
                      <td>
                        <label className="sr-only" htmlFor={`kind-${index}`}>
                          {row.word} counts as
                        </label>
                        <select id={`kind-${index}`} className="input" value={row.chosen} onChange={(e) => changeKind(row.word, e.target.value)}>
                          <option value={NOT_SURE}>Not sure yet</option>
                          {kinds.map((kind) => (
                            <option key={kind.id} value={kind.id}>
                              {kind.label}
                            </option>
                          ))}
                        </select>
                        <p className="field-note">{row.by_name && row.chosen === row.by_name ? "Matched by name." : row.chosen === NOT_SURE ? "No kind has this name. Pick one, or leave it." : `You picked ${kindLabel(row.chosen)}.`}</p>
                      </td>
                      <td>
                        <TierMark level={levelFor(row.chosen, preset)} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="field-note">Not sure yet counts as high risk. Nothing in the file can pick a kind for you.</p>
            {noKind > 0 && (
              <p className="field-note" data-testid="no-kind">
                {noKind === 1 ? "1 more piece of work has" : `${noKind} more pieces of work have`} no kind in the log, so {noKind === 1 ? "it counts" : "they count"} as Not sure yet. To change that, fill in the kind in your spreadsheet and bring the file back.
              </p>
            )}
          </section>
        )}
        {read.log && read.log.kinds.length === 0 && read.pieces.length > 0 && (
          <section className="paper" aria-labelledby="kinds-title">
            <h2 id="kinds-title" className="paper-title">
              Kinds of work
            </h2>
            <p data-testid="no-kind">
              The log doesn&apos;t say what kind of work any piece is, so {read.pieces.length === 1 ? "it counts" : "they all count"} as Not sure yet, which is high risk under your {preset.name} policy. To change that, add a Kind of work column in your spreadsheet and bring the file back.
            </p>
          </section>
        )}

        <section className="paper" aria-labelledby="spend-title">
          <h2 id="spend-title" className="paper-title">
            Spend
          </h2>
          {read.spend ? (
            <p>
              <span className="field-main figure">{dollars(read.spend.cents)}</span> from {read.spend.name}: {plural(read.spend.lines, "line", "lines")}
              {read.spend.first && read.spend.last ? `, ${day(read.spend.first)} to ${day(read.spend.last)}` : ""}, read from the columns {read.spend.date_column} and {read.spend.amount_column}.
              {read.spend.refunds ? ` ${plural(read.spend.refunds, "refund was", "refunds were")} taken off.` : ""}
            </p>
          ) : (
            <p>No spend sheet. {total.from ? `The pilot log adds up to ${dollars(total.cents)}, from ${total.from} of ${plural(total.of, "piece", "pieces")}.` : "Nothing on record says what the pilot spent."}</p>
          )}
          {[...spendProblems, ...spendSkipped].length > 0 && (
            <ul className="line-list">
              {[...spendProblems, ...spendSkipped]
                .sort((a, b) => a.line - b.line)
                .map((problem, index) => (
                  <li key={`${problem.line}-${index}`}>
                    <GapShape />
                    <span>
                      Line {problem.line}: {problem.text}
                    </span>
                  </li>
                ))}
            </ul>
          )}
          {spendPdfs.map((file) => (
            <p key={file.sha256 + file.folder} className="gap-note">
              <GapShape />
              <span>
                {file.name} is counted as a spend file
                <span>
                  Inkfast can&apos;t read amounts inside it. If it isn&apos;t in the spend sheet already, add it there.
                  {named.has(file.sha256) ? " The pilot log also names it as a source or a file." : ""} If it isn&apos;t about spend, change where it belongs under Files.
                </span>
              </span>
            </p>
          ))}
        </section>

        <section className="paper" aria-labelledby="files-title">
          <h2 id="files-title" className="paper-title">
            Files
          </h2>
          <p>
            {plural(files.length, "file", "files")}, sorted by the folder each was in. {!read.log ? "" : named.size ? `${named.size} ${named.size === 1 ? "is" : "are"} named in the pilot log.` : "None is named in the pilot log."}
          </p>
          <dl className="totals totals--list">
            {FILE_GROUPS.filter((group) => counts[group.id]).map((group) => (
              <div key={group.id}>
                <dt>{(counts[group.id] === 1 ? group.one : group.many).replace(/^./, (c) => c.toUpperCase())}</dt>
                <dd>{counts[group.id]}</dd>
              </div>
            ))}
          </dl>
          <details className="rescue-details">
            <summary>Change where a file belongs</summary>
            <ul className="form-stack">
              {chosen
                .filter((item) => !item.csv || item.csv.as === "file")
                .map((item, index) => (
                  <li key={item.key} className="form-row">
                    <div className="field-group field-group--small">
                      <label htmlFor={`belongs-${index}`}>
                        {item.name}, {sizeWords(item.size)}. Belongs with
                      </label>
                      <select id={`belongs-${index}`} className="input" value={item.group} onChange={(e) => setGroup(item.key, e.target.value as FileGroup)}>
                        {FILE_GROUPS.filter((group) => group.id !== "log").map((group) => (
                          <option key={group.id} value={group.id}>
                            {group.many.replace(/^./, (c) => c.toUpperCase())}
                          </option>
                        ))}
                      </select>
                    </div>
                  </li>
                ))}
            </ul>
          </details>
        </section>
        <p className="one-column-only">
          <a href="#review-question">Back to the top, to {read.log ? "rebuild the trail" : "bring these in"}</a>
        </p>
      </div>
    </div>
  );
}
