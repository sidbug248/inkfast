"use client";

import { useRouter } from "next/navigation";
import { HOST_CHOICE, MODEL_HOSTS } from "@/lib/model-origin";
import type { ModelHost } from "@/lib/types";
import { useEffect, useRef, useState } from "react";
import { fileNameOf, looksLikePath, toPath } from "@/lib/local-path";
import { deskPost } from "@/lib/desk-api";
import { blockersOf, levelFor, NOT_SURE, statusFor, tierFor } from "@/lib/policy";
import { isGap, isStep, type Cost, type NextStep, type Outcome, type Output, type Preset, type Receipt, type Source, type SourceFile } from "@/lib/types";
import { StatusMark, TierMark } from "./Marks";

type Person = { name: string; role: string | null; can_sign: boolean };
type Kind = { id: string; label: string };

type SourceRow = { key: number; text: string; url?: string; file?: SourceFile; checked: boolean; checkedBy: string; private: boolean };
type ToolRow = { key: number; tool: string; usedFor: string; provider: string; ranIn: ModelHost | "" };
type CheckRow = { key: number; name: string; result: "passed" | "failed" | "not_run" | "not_applicable"; by: string; note?: string };

type Props = {
  preset: Preset;
  kinds: readonly Kind[];
  people: Person[];
  companyName: string;
  /** Set when changing an existing receipt. */
  existing?: { receipt: Receipt; version: number };
  /** Words to start a new receipt with, like a rescue's go or no-go. Nothing here can set a tier. */
  prefill?: { title: string; summary?: string; kind: string; team?: string; outcomeType?: NonNullable<Outcome["type"]>; outcomeText?: string; outcomePrivate?: boolean; question?: string; outcomeLabel?: string; replaces?: { id: string; title: string } };
};

/** Files are read here and sent as text, so the door only ever has to accept one kind of request. */
const MAX_FILE_BYTES = 20 * 1024 * 1024;

function asBase64(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error);
    reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
    reader.readAsDataURL(file);
  });
}

async function upload(file: File): Promise<{ ok: true; file: SourceFile } | { ok: false; error: string }> {
  if (file.size > MAX_FILE_BYTES) return { ok: false, error: `${file.name} is bigger than 20 MB, so it wasn't added. Link to it instead.` };
  const reply = await deskPost<{ file: SourceFile }>("/api/desk/files", { name: file.name, media_type: file.type || undefined, base64: await asBase64(file) });
  return reply.ok ? { ok: true, file: reply.data.file } : { ok: false, error: reply.error };
}

const sizeWords = (bytes: number) => (bytes < 1024 ? `${bytes} bytes` : bytes < 1048576 ? `${Math.round(bytes / 1024)} KB` : `${(bytes / 1048576).toFixed(1)} MB`);

const looksLikeLink = (value: string) => /^https?:\/\/\S+$/i.test(value.trim());

/** Reads a typed amount like "1,200.50". Nothing typed is undefined. Anything unreadable stays NaN, for the server to refuse. */
const number = (value: string) => {
  const clean = value.replace(/[$,\s]/g, "");
  return clean === "" ? undefined : Number(clean);
};

function FieldError({ id, message }: { id: string; message?: string }) {
  if (!message) return null;
  return (
    <p id={id} className="field-error">
      {message}
    </p>
  );
}

const describedBy = (id: string, message?: string) => (message ? { "aria-invalid": true as const, "aria-describedby": id } : {});

let rowKey = 0;
const nextKey = () => (rowKey += 1);

export function ReceiptForm({ preset, kinds, people, companyName, existing, prefill }: Props) {
  const router = useRouter();
  const start = existing?.receipt;
  const firstName = people[0]?.name ?? "";

  const [title, setTitle] = useState(start?.work.title ?? prefill?.title ?? "");
  const [summary, setSummary] = useState(start?.work.summary ?? prefill?.summary ?? "");
  const [kind, setKind] = useState(start?.work.kind ?? prefill?.kind ?? "");
  const [maker, setMaker] = useState(start ? (start.work.made_by?.name ?? "") : firstName);
  const [team, setTeam] = useState(start?.work.team ?? prefill?.team ?? "");
  const [link, setLink] = useState(start?.work.output_url ?? "");
  const [delivered, setDelivered] = useState(start?.work.delivered_to ?? "");
  const [pasted, setPasted] = useState("");
  const [output, setOutput] = useState<Output | undefined>(start?.work.output);
  const [workPrivate, setWorkPrivate] = useState(start?.work.output?.private ?? true);
  const [dropOver, setDropOver] = useState(false);
  const [dropNote, setDropNote] = useState(start?.work.output?.name ? `${start.work.output.name} is attached.` : "");

  const madeWith = start && !isGap(start.made_with) ? start.made_with : null;
  const [tools, setTools] = useState<ToolRow[]>(() => (madeWith?.length ? madeWith : [{ tool: "", used_for: "" }]).map((t) => ({ key: nextKey(), tool: t.model ?? t.tool, usedFor: t.used_for ?? "", provider: t.provider ?? "", ranIn: t.ran_in ?? "" })));

  const startSources = start && !isGap(start.sources) ? start.sources : [];
  const [sources, setSources] = useState<SourceRow[]>(() =>
    (startSources.length ? startSources : [{ title: "", checked: false, private: false } as Source]).map((s) => ({ key: nextKey(), text: s.local?.path ?? s.url ?? s.title, url: s.url, file: s.file, checked: s.checked, checkedBy: s.checked_by ?? firstName, private: s.private })),
  );
  const startChecks = start && !isGap(start.checks) ? start.checks : [];
  const [checks, setChecks] = useState<CheckRow[]>(() => (startChecks.length ? startChecks : [{ name: "", result: "not_run" as const, by: firstName }]).map((c) => ({ key: nextKey(), name: c.name, result: c.result, by: c.by, note: c.note })));

  const startCost = start && !isGap(start.cost) ? start.cost : null;
  const [total, setTotal] = useState(startCost?.total_usd !== undefined ? String(startCost.total_usd) : "");
  const [tokens, setTokens] = useState(startCost?.tokens !== undefined ? String(startCost.tokens) : "");
  const [fees, setFees] = useState(startCost?.tool_fees_usd !== undefined ? String(startCost.tool_fees_usd) : "");
  const [hours, setHours] = useState(startCost?.hours !== undefined ? String(startCost.hours) : "");
  const [rough, setRough] = useState(startCost?.rough ?? false);
  const [costPrivate, setCostPrivate] = useState(startCost?.private ?? false);

  const startOutcome = start?.outcome && !isGap(start.outcome) ? start.outcome : null;
  const [outcomeType, setOutcomeType] = useState<Outcome["type"] | "">(startOutcome?.type ?? prefill?.outcomeType ?? "");
  const [outcomeText, setOutcomeText] = useState(startOutcome?.summary ?? prefill?.outcomeText ?? "");
  const [outcomePrivate, setOutcomePrivate] = useState(startOutcome?.private ?? prefill?.outcomePrivate ?? false);

  const startNext = isStep(start?.next) ? start.next : null;
  const [fixAction, setFixAction] = useState(startNext?.action ?? "");
  const [fixOwner, setFixOwner] = useState(startNext?.owner ?? (maker || firstName));
  const [fixBy, setFixBy] = useState(startNext?.by ?? "");

  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const errorSummary = useRef<HTMLDivElement>(null);

  // What the policy will say about this as it's being filled in. The server decides again on saving.
  const liveSources: Source[] = sources.filter((s) => s.text.trim()).map((s) => ({ title: s.text.trim(), checked: s.checked, private: s.private }));
  const liveChecks = checks.filter((c) => c.name.trim()).map((c) => ({ name: c.name.trim(), result: c.result, by: c.by, note: c.note }));
  const level = kind ? levelFor(kind, preset) : null;
  const stops = level ? blockersOf(liveChecks, liveSources.length ? liveSources : { missing: true, reason: "" }, level, preset) : [];
  const status = level ? statusFor(stops, level, preset) : null;
  const needsFix = status === "needs_fix";
  const rule = level ? preset.tiers[level] : null;
  const whoSigns =
    rule?.signature === "named"
      ? (() => {
          const signers = people.filter((p) => p.can_sign).map((p) => p.name);
          return signers.length ? ` ${signers.join(" or ")} can sign this.` : " Nobody on your list can sign this yet.";
        })()
      : (rule?.signature === "other" || rule?.signature === "maker") && !maker
        ? " Nobody recorded who made this, so a named approver has to sign it."
        : rule?.signature === "other"
          ? ` Anyone but ${maker} can sign this.`
          : rule?.signature === "maker"
            ? ` That's ${maker}.`
            : "";

  const peopleOptions = (selected?: string) => (
    <>
      {selected && !people.some((p) => p.name === selected) && <option value={selected}>{selected}</option>}
      {people.map((person) => (
        <option key={person.name} value={person.name}>
          {person.name}
        </option>
      ))}
    </>
  );

  const attachWork = async (file: File | undefined) => {
    if (!file) return;
    setDropNote(`Adding ${file.name}.`);
    const reply = await upload(file);
    if (!reply.ok) {
      setDropNote(reply.error);
      return;
    }
    setOutput({ kind: "file", sha256: reply.file.sha256, name: reply.file.name, media_type: reply.file.media_type, size: reply.file.size, private: workPrivate });
    setPasted("");
    setDropNote(`${file.name} is ready, ${sizeWords(file.size)}. Its contents stay on your desk.`);
  };

  const attachSource = async (key: number, file: File | undefined) => {
    if (!file) return;
    const reply = await upload(file);
    setSources((rows) =>
      rows.map((row) => (row.key === key ? (reply.ok ? { ...row, text: row.text || file.name, url: undefined, file: reply.file } : row) : row)),
    );
    if (!reply.ok) setErrors((found) => ({ ...found, sources: reply.error }));
  };

  const draft = () => {
    // Whatever's blank is left out, and the server marks what's missing. Unreadable text goes as null, for the server to refuse by name.
    const costValue: Cost = { total_usd: number(total), tokens: number(tokens), tool_fees_usd: number(fees), hours: number(hours), rough, private: costPrivate };
    const keptNext: NextStep | null = needsFix ? { action: fixAction, owner: fixOwner, ...(fixBy ? { by: fixBy } : {}) } : null;
    return {
      title,
      summary,
      kind,
      team,
      made_by: maker ? { name: maker, ...(people.find((p) => p.name === maker)?.role ? { role: people.find((p) => p.name === maker)!.role! } : {}) } : undefined,
      output_url: link,
      delivered_to: delivered,
      ...(prefill?.replaces ? { replaces: prefill.replaces.id } : {}),
      ...(output ? { output: { ...output, private: workPrivate } } : {}),
      ...(pasted.trim() ? { pasted: { text: pasted, private: workPrivate } } : {}),
      made_with: tools
        .filter((t) => t.tool.trim() || t.usedFor.trim())
        .map((t) => ({ tool: t.tool.trim(), ...(t.provider.trim() ? { provider: t.provider.trim() } : {}), ...(t.ranIn ? { ran_in: t.ranIn } : {}), ...(t.usedFor.trim() ? { used_for: t.usedFor.trim() } : {}) })),
      sources: liveSources.length
        ? sources
            .filter((s) => s.text.trim())
            .map((s) => {
              const typed = s.text.trim();
              // A path to a file on this computer is fingerprinted when the receipt is signed, and watched after.
              const isPath = looksLikePath(typed);
              const isLink = !isPath && looksLikeLink(typed);
              return {
                title: isPath ? fileNameOf(toPath(typed)) : isLink ? typed.replace(/^https?:\/\/(www\.)?/i, "").replace(/\/$/, "") : typed,
                ...(isPath ? { local: { path: toPath(typed) } } : {}),
                ...(isLink ? { url: typed } : s.url ? { url: s.url } : {}),
                ...(s.file ? { file: s.file } : {}),
                checked: s.checked,
                ...(s.checked ? { checked_by: s.checkedBy } : {}),
                private: s.private,
              };
            })
        : { missing: true, reason: "Nobody recorded the sources." },
      checks: liveChecks,
      cost: costValue,
      outcome: outcomeType || outcomeText.trim() ? { ...(outcomeType ? { type: outcomeType } : {}), ...(outcomeText.trim() ? { summary: outcomeText } : {}), private: outcomePrivate } : null,
      next: keptNext,
    };
  };

  const fieldOf: Record<string, string> = {
    title: "d-title",
    kind: "d-kind",
    work: "d-paste",
    output_url: "d-link",
    made_with: `d-tool-${tools[0]?.key}`,
    sources: `d-source-${sources[0]?.key}`,
    checks: `d-check-${checks[0]?.key}`,
    cost: "d-cost",
    cost_total: "d-cost",
    cost_tokens: "d-tokens",
    cost_fees: "d-fees",
    cost_hours: "d-hours",
    outcome: "d-outcome-type",
    next_action: "d-fix-action",
    next_owner: "d-fix-owner",
    next_by: "d-fix-by",
  };
  const problems = Object.entries(errors).filter(([field]) => field !== "form");

  // Focus goes to the first thing that needs another look, the moment the message exists.
  useEffect(() => {
    if (!Object.keys(errors).length) return;
    (form.current?.querySelector<HTMLElement>('[aria-invalid="true"]') ?? errorSummary.current)?.focus();
  }, [errors]);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    const reply = existing
      ? await deskPost<{ receipt: Receipt }>(`/api/desk/receipts/${existing.receipt.id}`, { version: existing.version, draft: draft() })
      : await deskPost<{ receipt: Receipt }>("/api/desk/receipts", draft());
    setSaving(false);
    if (!reply.ok) {
      setErrors({ ...reply.fields, form: reply.error });
      return;
    }
    setErrors({});
    router.push(`/receipts/${reply.data.receipt.id}?saved=1`);
    router.refresh();
  };

  return (
    <form className="receipt-form" ref={form} onSubmit={submit} noValidate>
      <article className="paper paper--receipt" aria-labelledby="form-title">
        <header className="receipt-head">
          <p className="receipt-meta">{companyName}</p>
          <div className="field-group">
            <h1 className="form-title">
              <label htmlFor="d-title" id="form-title">
                {prefill?.question ?? "What did AI make?"}
              </label>
            </h1>
            <input id="d-title" className="input input--title" value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} {...describedBy("d-title-error", errors.title)} />
            <FieldError id="d-title-error" message={errors.title} />
          </div>
        </header>

        <dl className="fields">
          <div data-field="work">
            <dt>Work</dt>
            <dd className="form-stack">
              {prefill?.replaces && (
                <p className="field-note" data-testid="replaces-note">
                  This replaces <span className="field-main">{prefill.replaces.title}</span>, which was withdrawn. It starts from the old receipt's title, summary, kind, team and what it produced. Everything else is filled in fresh. The withdrawn receipt stays as it is, and its pages will point here once this one is signed.
                </p>
              )}
              <div className="field-group field-group--small">
                <label htmlFor="d-summary">In a sentence or two</label>
                <textarea id="d-summary" className="input" rows={2} value={summary} onChange={(e) => setSummary(e.target.value)} />
              </div>
              <div className="field-group field-group--small">
                <label htmlFor="d-kind">Kind of work</label>
                <select id="d-kind" className="input" value={kind} onChange={(e) => setKind(e.target.value)} {...describedBy("d-kind-error", errors.kind)}>
                  <option value="">Pick one</option>
                  {(!start || start.work.kind === NOT_SURE) && <option value={NOT_SURE}>Not sure yet</option>}
                  {kinds.map((k) => (
                    <option key={k.id} value={k.id}>
                      {k.label}
                    </option>
                  ))}
                </select>
                <FieldError id="d-kind-error" message={errors.kind} />
              </div>
              <div className="form-inline">
                <div className="field-group field-group--small">
                  <label htmlFor="d-maker">Made by</label>
                  <select id="d-maker" className="input" value={maker} onChange={(e) => setMaker(e.target.value)}>
                    <option value="">Not recorded</option>
                    {peopleOptions(maker)}
                  </select>
                </div>
                <div className="field-group field-group--small">
                  <label htmlFor="d-team">Team</label>
                  <input id="d-team" className="input" value={team} onChange={(e) => setTeam(e.target.value)} />
                </div>
              </div>
              <div
                className="form-drop"
                data-over={dropOver}
                data-testid="work-drop"
                onDragEnter={(e) => {
                  e.preventDefault();
                  setDropOver(true);
                }}
                onDragOver={(e) => {
                  e.preventDefault();
                  setDropOver(true);
                }}
                onDragLeave={() => setDropOver(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDropOver(false);
                  void attachWork(e.dataTransfer.files[0]);
                }}
              >
                <div className="field-group field-group--small">
                  <label htmlFor="d-paste">The work itself. Paste it here, or drop a file here.</label>
                  <textarea id="d-paste" className="input" rows={2} placeholder="Paste the output" value={pasted} onChange={(e) => setPasted(e.target.value)} {...describedBy("d-paste-error", errors.work)} />
                  <FieldError id="d-paste-error" message={errors.work} />
                </div>
                <div className="action-row">
                  <label className="button button--quiet file-button">
                    Choose a file instead
                    <input type="file" className="sr-only" data-testid="work-file" onChange={(e) => void attachWork(e.target.files?.[0])} />
                  </label>
                  <span className="field-note" role="status">
                    {dropNote || "The contents stay on your desk. A hash proves which contents were signed."}
                  </span>
                </div>
              </div>
              <div className="field-group field-group--small">
                <label htmlFor="d-link">Or a link to it</label>
                <input id="d-link" className="input" type="url" placeholder="https://" value={link} onChange={(e) => setLink(e.target.value)} {...describedBy("d-link-error", errors.output_url)} />
                <FieldError id="d-link-error" message={errors.output_url} />
              </div>
              <div className="field-group field-group--small">
                <label htmlFor="d-delivered">Who has it been sent to? Leave this empty if it hasn&apos;t gone out.</label>
                <input id="d-delivered" className="input" value={delivered} onChange={(e) => setDelivered(e.target.value)} />
              </div>
              <label className="toggle">
                <input type="checkbox" role="switch" checked={workPrivate} onChange={(e) => setWorkPrivate(e.target.checked)} />
                <span>
                  Keep the work itself private <span className="toggle-state" aria-hidden>{workPrivate ? "on" : "off"}</span>
                </span>
              </label>
            </dd>
          </div>

          <div data-field="made_with">
            <dt>Made with</dt>
            <dd className="form-stack">
              {tools.map((row, index) => (
                  <div className="form-stack" key={row.key}>
                  <div className="form-inline">
                    <div className="field-group field-group--small">
                      <label htmlFor={`d-tool-${row.key}`}>AI tool</label>
                      <input
                        id={`d-tool-${row.key}`}
                        className="input"
                        value={row.tool}
                        onChange={(e) => setTools((rows) => rows.map((r) => (r.key === row.key ? { ...r, tool: e.target.value } : r)))}
                        {...(index === 0 ? describedBy("d-tool-error", errors.made_with) : {})}
                      />
                    </div>
                    <div className="field-group field-group--small">
                      <label htmlFor={`d-use-${row.key}`}>Used for</label>
                      <input id={`d-use-${row.key}`} className="input" value={row.usedFor} onChange={(e) => setTools((rows) => rows.map((r) => (r.key === row.key ? { ...r, usedFor: e.target.value } : r)))} />
                    </div>
                  </div>
                  <div className="form-inline">
                    <div className="field-group field-group--small">
                      <label htmlFor={`d-provider-${row.key}`}>Model provider (optional)</label>
                      <input id={`d-provider-${row.key}`} className="input" value={row.provider} placeholder="Anthropic, Ollama" onChange={(e) => setTools((rows) => rows.map((r) => (r.key === row.key ? { ...r, provider: e.target.value } : r)))} />
                    </div>
                    <div className="field-group field-group--small">
                      <label htmlFor={`d-ran-${row.key}`}>Where it ran (optional)</label>
                      <select id={`d-ran-${row.key}`} className="input" value={row.ranIn} onChange={(e) => setTools((rows) => rows.map((r) => (r.key === row.key ? { ...r, ranIn: e.target.value as ModelHost | "" } : r)))}>
                        <option value="">Not said</option>
                        {MODEL_HOSTS.map((host) => (
                          <option key={host} value={host}>
                            {HOST_CHOICE[host]}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                  </div>
                ))}
              <FieldError id="d-tool-error" message={errors.made_with} />
              <div>
                <button type="button" className="text-button" onClick={() => setTools((rows) => [...rows, { key: nextKey(), tool: "", usedFor: "", provider: "", ranIn: "" }])}>
                  Add another tool
                </button>
              </div>
            </dd>
          </div>

          <div data-field="sources">
            <dt>Sources</dt>
            <dd>
              {sources.map((row) => (
                <div
                  className="form-row"
                  key={row.key}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault();
                    void attachSource(row.key, e.dataTransfer.files[0]);
                  }}
                >
                  <div className="field-group field-group--small">
                    <label htmlFor={`d-source-${row.key}`}>Source, or drop a file</label>
                    <input id={`d-source-${row.key}`} className="input" value={row.text} onChange={(e) => setSources((rows) => rows.map((r) => (r.key === row.key ? { ...r, text: e.target.value } : r)))} {...describedBy("d-sources-error", errors.sources)} />
                  </div>
                  <div className="action-row">
                    <label className="text-button file-button">
                      Choose a file
                      <input type="file" className="sr-only" aria-label={`Choose a file for source ${row.text || "without a name yet"}`} onChange={(e) => void attachSource(row.key, e.target.files?.[0])} />
                    </label>
                    {row.file && <span className="field-note">{row.file.name} is ready. Its contents stay on your desk.</span>}
                  </div>
                  <div className="form-inline">
                    <label className="toggle">
                      <input type="checkbox" role="switch" data-source-checked checked={row.checked} onChange={(e) => setSources((rows) => rows.map((r) => (r.key === row.key ? { ...r, checked: e.target.checked } : r)))} />
                      <span>
                        Checked <span className="toggle-state" aria-hidden>{row.checked ? "on" : "off"}</span>
                      </span>
                    </label>
                    {row.checked && (
                      <div className="field-group field-group--small">
                        <label htmlFor={`d-source-by-${row.key}`}>By</label>
                        <select id={`d-source-by-${row.key}`} className="input" value={row.checkedBy} onChange={(e) => setSources((rows) => rows.map((r) => (r.key === row.key ? { ...r, checkedBy: e.target.value } : r)))}>
                          {peopleOptions(row.checkedBy)}
                        </select>
                      </div>
                    )}
                  </div>
                  <label className="toggle">
                    <input type="checkbox" role="switch" checked={row.private} onChange={(e) => setSources((rows) => rows.map((r) => (r.key === row.key ? { ...r, private: e.target.checked } : r)))} />
                    <span>
                      Private <span className="toggle-state" aria-hidden>{row.private ? "on" : "off"}</span>
                    </span>
                  </label>
                </div>
              ))}
              <FieldError id="d-sources-error" message={errors.sources} />
              <div>
                <button type="button" className="text-button" onClick={() => setSources((rows) => [...rows, { key: nextKey(), text: "", checked: false, checkedBy: firstName, private: false }])}>
                  Add another source
                </button>
              </div>
            </dd>
          </div>

          <div data-field="risk_tier">
            <dt>Risk tier</dt>
            <dd>
              {level ? (
                <>
                  <span className="field-main">
                    <TierMark level={level} />
                  </span>
                  <p className="field-note" data-testid="tier-note">
                    {tierFor(kind, preset).rule} Set by the {preset.name} policy. Nobody fills this in, and no AI tool can change it.
                  </p>
                </>
              ) : (
                <span className="muted">Pick the kind of work, and your {preset.name} policy sets this.</span>
              )}
            </dd>
          </div>

          <div data-field="checks">
            <dt>Checks</dt>
            <dd>
              {checks.map((row) => (
                <div className="form-row" key={row.key}>
                  <div className="field-group field-group--small">
                    <label htmlFor={`d-check-${row.key}`}>What was checked</label>
                    <input id={`d-check-${row.key}`} className="input" value={row.name} onChange={(e) => setChecks((rows) => rows.map((r) => (r.key === row.key ? { ...r, name: e.target.value } : r)))} {...describedBy("d-checks-error", errors.checks)} />
                  </div>
                  <div className="form-inline">
                    <div className="field-group field-group--small">
                      <label htmlFor={`d-check-result-${row.key}`}>Result</label>
                      <select id={`d-check-result-${row.key}`} className="input" value={row.result} onChange={(e) => setChecks((rows) => rows.map((r) => (r.key === row.key ? { ...r, result: e.target.value as CheckRow["result"] } : r)))}>
                        <option value="not_run">Not run yet</option>
                        <option value="passed">Passed</option>
                        <option value="failed">Failed</option>
                        <option value="not_applicable">Not applicable</option>
                      </select>
                    </div>
                    <div className="field-group field-group--small">
                      <label htmlFor={`d-check-by-${row.key}`}>Checked by</label>
                      <select id={`d-check-by-${row.key}`} className="input" value={row.by} onChange={(e) => setChecks((rows) => rows.map((r) => (r.key === row.key ? { ...r, by: e.target.value } : r)))}>
                        {peopleOptions(row.by)}
                      </select>
                    </div>
                  </div>
                </div>
              ))}
              <FieldError id="d-checks-error" message={errors.checks} />
              <p className="field-note" data-testid="checks-evidence-note">
                A check shows as a pass only once evidence is attached to it, on the saved receipt. Until then it shows as unknown.
              </p>
              <div>
                <button type="button" className="text-button" onClick={() => setChecks((rows) => [...rows, { key: nextKey(), name: "", result: "not_run", by: firstName }])}>
                  Add another check
                </button>
              </div>
            </dd>
          </div>

          <div data-field="approved_by">
            <dt>Approved by</dt>
            <dd>
              <span className="field-main">Not signed yet</span>
            </dd>
          </div>

          <div data-field="cost">
            <dt>Cost</dt>
            <dd className="form-stack">
              <p className="field-note">Fill in what you know. Leave the rest blank.</p>
              <div className="form-inline">
                <div className="field-group field-group--small">
                  <label htmlFor="d-cost">Total, in dollars</label>
                  <input id="d-cost" className="input input--money" inputMode="decimal" value={total} onChange={(e) => setTotal(e.target.value)} {...describedBy("d-cost-error", errors.cost_total)} />
                  <FieldError id="d-cost-error" message={errors.cost_total} />
                </div>
                <div className="field-group field-group--small">
                  <label htmlFor="d-hours">People&apos;s hours</label>
                  <input id="d-hours" className="input input--money" inputMode="decimal" value={hours} onChange={(e) => setHours(e.target.value)} {...describedBy("d-hours-error", errors.cost_hours)} />
                  <FieldError id="d-hours-error" message={errors.cost_hours} />
                </div>
              </div>
              <div className="form-inline">
                <div className="field-group field-group--small">
                  <label htmlFor="d-tokens">Tokens, if you track them</label>
                  <input id="d-tokens" className="input" inputMode="numeric" value={tokens} onChange={(e) => setTokens(e.target.value)} {...describedBy("d-tokens-error", errors.cost_tokens)} />
                  <FieldError id="d-tokens-error" message={errors.cost_tokens} />
                </div>
                <div className="field-group field-group--small">
                  <label htmlFor="d-fees">Tool fees, if you track them</label>
                  <input id="d-fees" className="input" inputMode="decimal" value={fees} onChange={(e) => setFees(e.target.value)} {...describedBy("d-fees-error", errors.cost_fees)} />
                  <FieldError id="d-fees-error" message={errors.cost_fees} />
                </div>
              </div>
              <label className="toggle">
                <input type="checkbox" role="switch" checked={rough} onChange={(e) => setRough(e.target.checked)} />
                <span>
                  These are rough numbers <span className="toggle-state" aria-hidden>{rough ? "on" : "off"}</span>
                </span>
              </label>
              <label className="toggle">
                <input type="checkbox" role="switch" checked={costPrivate} onChange={(e) => setCostPrivate(e.target.checked)} />
                <span>
                  Private <span className="toggle-state" aria-hidden>{costPrivate ? "on" : "off"}</span>
                </span>
              </label>
            </dd>
          </div>

          <div data-field="outcome">
            <dt>Outcome</dt>
            <dd className="form-stack">
              <div className="field-group field-group--small">
                <label htmlFor="d-outcome-type">What it produced</label>
                <select id="d-outcome-type" className="input" value={outcomeType} onChange={(e) => setOutcomeType(e.target.value as Outcome["type"] | "")} {...describedBy("d-outcome-error", errors.outcome)}>
                  <option value="">Not known yet</option>
                  <option value="number">A number</option>
                  <option value="decision">A decision</option>
                  <option value="deliverable">A deliverable</option>
                </select>
                <FieldError id="d-outcome-error" message={errors.outcome} />
              </div>
              <div className="field-group field-group--small">
                <label htmlFor="d-outcome">{prefill?.outcomeLabel ?? "In a sentence"}</label>
                <input id="d-outcome" className="input" value={outcomeText} onChange={(e) => setOutcomeText(e.target.value)} />
              </div>
              {(outcomeType || outcomeText.trim()) && (
                <label className="toggle">
                  <input type="checkbox" role="switch" checked={outcomePrivate} onChange={(e) => setOutcomePrivate(e.target.checked)} />
                  <span>
                    Private <span className="toggle-state" aria-hidden>{outcomePrivate ? "on" : "off"}</span>
                  </span>
                </label>
              )}
            </dd>
          </div>

          <div data-field="next">
            <dt>Next</dt>
            <dd>
              {needsFix ? (
                <div className="form-stack" data-testid="next-fix">
                  <div className="field-group field-group--small">
                    <label htmlFor="d-fix-action">This can&apos;t be stamped yet. What needs fixing? Leave this blank to use what&apos;s stopping the stamp.</label>
                    <input id="d-fix-action" className="input" value={fixAction} onChange={(e) => setFixAction(e.target.value)} {...describedBy("d-fix-action-error", errors.next_action)} />
                    <FieldError id="d-fix-action-error" message={errors.next_action} />
                  </div>
                  <div className="form-inline">
                    <div className="field-group field-group--small">
                      <label htmlFor="d-fix-owner">Who owns the fix</label>
                      <select id="d-fix-owner" className="input" value={fixOwner} onChange={(e) => setFixOwner(e.target.value)} {...describedBy("d-fix-owner-error", errors.next_owner)}>
                        {peopleOptions(fixOwner)}
                      </select>
                      <FieldError id="d-fix-owner-error" message={errors.next_owner} />
                    </div>
                    <div className="field-group field-group--small">
                      <label htmlFor="d-fix-by">By when, if there&apos;s a date</label>
                      <input id="d-fix-by" className="input" type="date" value={fixBy} onChange={(e) => setFixBy(e.target.value)} {...describedBy("d-fix-by-error", errors.next_by)} />
                      <FieldError id="d-fix-by-error" message={errors.next_by} />
                    </div>
                  </div>
                </div>
              ) : (
                <span className="muted">{status === "recorded" ? `Nothing next. The ${preset.name} policy doesn't ask for a signature on this.` : "Whoever signs sets this."}</span>
              )}
            </dd>
          </div>

          <div data-field="stamp" className="stamp-row">
            <dt>Stamp</dt>
            <dd>
              <span className="seal-slot" aria-hidden />
              <span className="muted">Not stamped yet.</span>
            </dd>
          </div>
        </dl>
      </article>

      <aside className="rail" aria-label="What happens when you save">
        <h2 className="rail-title" data-testid="form-status">
          <StatusMark status={needsFix ? "needs_fix" : "waiting"} label={!level ? "Pick the kind of work first" : needsFix ? "This can't be stamped yet" : status === "recorded" ? "This will be recorded" : "This will wait for a stamp"} />
        </h2>
        {needsFix ? (
          <>
            <ul className="rail-stops">
              {stops.map((stop) => (
                <li key={stop}>{stop}</li>
              ))}
            </ul>
            <p>Save it anyway. It hangs on the rail until the fix is in, and the person you name owns that.</p>
          </>
        ) : rule ? (
          <p>
            {rule.rule}
            {whoSigns}
          </p>
        ) : (
          <p>Your {preset.name} policy decides how much checking this needs.</p>
        )}
        {errors.form && (
          <div className="error-summary" role="alert" tabIndex={-1} ref={errorSummary} data-testid="form-error">
            <p className="field-main">{problems.length === 0 ? errors.form : problems.length === 1 ? "One thing needs another look." : `${problems.length} things need another look.`} Nothing was saved.</p>
            {problems.length > 0 && (
              <ul>
                {problems.map(([field, message]) => (
                  <li key={field}>
                    {fieldOf[field] ? (
                      <a
                        href={`#${fieldOf[field]}`}
                        onClick={(event) => {
                          event.preventDefault();
                          document.getElementById(fieldOf[field])?.focus();
                        }}
                      >
                        {message}
                      </a>
                    ) : (
                      message
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
        <button type="submit" className="button button--primary" disabled={saving}>
          {existing ? "Save these changes" : "Save this receipt"}
        </button>
        {existing && (
          <p>
            <a href={`/receipts/${existing.receipt.id}`}>Keep it as it was</a>
          </p>
        )}
        <p className="field-note">Drop works with a mouse. &quot;Choose a file&quot; is the keyboard way to do the same thing.</p>
      </aside>
    </form>
  );
}
