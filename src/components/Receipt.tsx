import { compact, dateOnly, dateTime, fingerprint, listOf, money, ownerLine, sentences } from "@/lib/format";
import { isFinished, isGap, nextStepDone, withdrawnAfterSigning, type Addendum, type Cost, type FieldKey, type Gap, type Outcome, type PlainEntry, type PublicReceipt, type Receipt as ReceiptType, type SourceChange, type Update, type Check } from "@/lib/types";
import { hasOrigin, originWords } from "@/lib/model-origin";
import { kinds, isTest } from "@/lib/policies";
import { NOT_SURE } from "@/lib/policy";
import { listOfChanges, type ChangedField } from "@/lib/verification";
import { isNetworkPath } from "@/lib/local-path";
import { CheckedShape, FailedShape, FinishedShape, GapShape, HiddenShape, StatusShape, TierMark, AlertShape, TestMark, NotApplicableShape, UnknownShape } from "./Marks";
import { exceptionOn, outcomeOf, OUTCOME_WORD, type CheckLabel, type Exception } from "@/lib/outcome";
import { EvidenceAttach, EvidencePrivacy } from "./EvidenceAttach";
import { LinkCheck } from "./LinkCheck";
import { CancelledSeal, Seal } from "./Seal";

const LABELS: Record<FieldKey, string> = {
  work: "Work",
  made_with: "Made with",
  sources: "Sources",
  risk_tier: "Risk tier",
  checks: "Checks",
  approved_by: "Approved by",
  cost: "Cost",
  outcome: "Outcome",
  next: "Next",
  stamp: "Stamp",
};


/** What an approved exception says on its check: who approved it, why, and until when. */
function exceptionNote(exception: Exception) {
  const why = exception.reason ? ` Why: ${exception.reason.replace(/([^.!?])$/, "$1.")}` : "";
  const until = exception.until ?? "";
  return exception.current
    ? `${exception.signer} approved this as an exception.${why} It holds until ${dateOnly(until)}.`
    : `${exception.signer} approved this as an exception.${why} It held until ${dateOnly(until)} and has run out, so it counts as a fail until someone renews it.`;
}

/** Every label has a word and a shape of its own, so color never carries it alone. */
function OutcomeShape({ outcome }: { outcome: CheckLabel }) {
  if (outcome === "pass") return <CheckedShape checked />;
  if (outcome === "fail") return <FailedShape />;
  if (outcome === "exception") return <AlertShape />;
  if (outcome === "not_applicable") return <NotApplicableShape />;
  return <UnknownShape />;
}

function Missing({ gap }: { gap: Gap }) {
  return (
    <p className="gap-note">
      <GapShape />
      <span>
        Missing
        <span>{gap.reason}</span>
      </span>
    </p>
  );
}

function Hidden({ children }: { children: React.ReactNode }) {
  return (
    <p className="hidden-note">
      <HiddenShape />
      <span>{children}</span>
    </p>
  );
}

function Changed({ hidden }: { hidden: boolean }) {
  return (
    <p className="gap-note" data-testid="changed-note">
      <FailedShape />
      <span>
        Changed since signing
        <span>{hidden ? "It's private, so it isn't shown." : "This is what's stored now, not what was signed."}</span>
      </span>
    </p>
  );
}

/** Whatever came in after the signature. It says so, and what was signed stays as it was. */
function AddedAfter({ addendum, companyName, owner }: { addendum: Addendum | Omit<Addendum, "value">; companyName: string; owner: boolean }) {
  const value = "value" in addendum ? addendum.value : null;
  return (
    <div className="added-after">
      {value === null ? (
        <Hidden>Hidden by {companyName}.</Hidden>
      ) : addendum.field === "cost" ? (
        <>
          {(value as Cost).total_usd !== undefined && <CostTotal cost={value as Cost} />}
          {costParts(value as Cost) && <p className="field-note">{sentences(costParts(value as Cost))}</p>}
        </>
      ) : addendum.field === "update" ? (
        <>{(value as Update).text}</>
      ) : (
        <>{outcomeWords(value as Outcome)}</>
      )}
      <p className="field-note">{sentences(`Added later by ${addendum.by}, ${dateOnly(addendum.at)}`, owner && (value as { private?: boolean } | null)?.private && "Private: hidden on verify links")}</p>
    </div>
  );
}

/** Inkfast's own note that a source changed after signing: a watched file, or a link someone checked. Never a person's words. */
function SourceMoved({ addendum, companyName, owner }: { addendum: Addendum | Omit<Addendum, "value">; companyName: string; owner: boolean }) {
  const value = "value" in addendum ? (addendum.value as SourceChange) : null;
  const where = owner ? "this computer" : `${companyName}'s computer`;
  const link = value?.link;
  return (
    <p className="gap-note alert-line" data-testid="source-changed">
      <AlertShape />
      <span>
        {value === null
          ? `A private source changed after this was signed.`
          : link
            ? value.now === null
              ? `${value.title}, a web page, is gone. It answered when it was checked on ${dateOnly(link.last_checked)}.`
              : `${value.title}, a web page, is different from when it was checked on ${dateOnly(link.last_checked)}.`
            : value.now === null
              ? `${value.title} can't be found on ${where} any more. It was there when this was signed.`
              : `${value.title} changed on ${where} after this was signed.`}{" "}
        {link ? `Someone checked the link on ${dateTime(addendum.at)}, after this was signed.` : `Inkfast noticed on ${dateTime(addendum.at)}.`} The receipt as signed hasn&apos;t changed; the {link ? "page" : value === null ? "source" : "file"} it rests on has.
      </span>
    </p>
  );
}

/**
 * Who stands behind a check, in words. An AI agent's check is its claim until evidence is attached; then it reads as
 * verified, which means there's something to look at, not that a person has.
 */
/** What an agent's stated risk did: it can raise the tier, never lower it. */
function statedRisk(receipt: ReceiptType | PublicReceipt) {
  const by = receipt.work.filed_by!;
  const said = `It said ${by.suggested_risk} risk${by.suggested_reason ? ` (${by.suggested_reason.replace(/[.!?]$/, "")})` : ""}.`;
  if (isGap(receipt.risk_tier)) return `${said} An agent can raise a tier, never lower it.`;
  if (receipt.risk_tier.raised_by) return `${said} That raised the tier to ${receipt.risk_tier.level}. An agent can raise a tier, never lower it.`;
  if (receipt.risk_tier.level === by.suggested_risk) return `${said} Policy says the same.`;
  return `${said} Policy says ${receipt.risk_tier.level}, and an agent can raise a tier, never lower it.`;
}

function checkStanding(check: Check, agent?: string) {
  const claimed = check.claimed || (agent !== undefined && check.by === agent);
  if (!claimed) return `Checked by ${check.by}.${check.evidence?.length ? " Evidence is attached." : ""}`;
  return check.evidence?.length
    ? `Verified: ${check.by}, an AI agent, ran it, and evidence is attached. A person still decides whether it's enough.`
    : `Claimed by ${check.by}, an AI agent. No evidence is attached, so it's the agent's word.`;
}

/** A Next row that has nothing next, on purpose. A shape and a word, never color alone. */
function ClosedNote({ shape, title, note }: { shape: React.ReactNode; title: string; note: string }) {
  return (
    <p className="closed-note">
      {shape}
      <span>
        <span className="field-main">{title}</span>
        <span className="field-note block">{note}</span>
      </span>
    </p>
  );
}

const OUTCOME_SAID = { number: "A number", decision: "A decision", deliverable: "A deliverable" } as const;
const outcomeWords = (outcome: Outcome) => outcome.summary ?? (outcome.type ? OUTCOME_SAID[outcome.type] : "");

/** The parts of a cost beyond its dollars, as words. "about" goes on each one if they're rough numbers. */
function costParts(cost: Cost) {
  const about = cost.rough ? "about " : "";
  const parts = listOf(
    cost.tokens !== undefined && `${about}${compact(cost.tokens)} tokens`,
    cost.tool_fees_usd !== undefined && `${about}${money(cost.tool_fees_usd)} in tool fees`,
    cost.hours !== undefined && `${about}${cost.hours} ${cost.hours === 1 ? "hour" : "hours"} of people's time`,
  );
  return parts && parts[0].toUpperCase() + parts.slice(1);
}

function CostTotal({ cost }: { cost: Cost }) {
  if (cost.total_usd === undefined) return <Missing gap={{ missing: true, reason: "Nobody recorded the dollars." }} />;
  return (
    <span className="field-main figure">
      {cost.rough ? "About " : ""}
      {money(cost.total_usd)}
    </span>
  );
}

function CostNote({ cost, owner }: { cost: Cost; owner: boolean }) {
  const blank = [cost.tokens === undefined && "tokens", cost.tool_fees_usd === undefined && "tool fees", cost.hours === undefined && "people's hours"].filter((part): part is string => !!part);
  // Hours are time, not money, so a reader shouldn't look for them inside the dollar figure.
  const note = sentences(costParts(cost), cost.hours !== undefined && "People's hours aren't in the dollars", blank.length > 0 && `Not recorded: ${listOfChanges(blank)}`, owner && cost.private && "Private: hidden on verify links");
  return note ? <p className="field-note">{note}</p> : null;
}

type Props = {
  receipt: ReceiptType | PublicReceipt;
  companyName: string;
  /** Owner view shows private values and notes that they are private. Public view never receives them. */
  view: "owner" | "public";
  plain?: PlainEntry;
  plainLabels?: Record<FieldKey, string>;
  landing?: boolean;
  /** The receipt is printing: the paper feeds out and the fields print in order. */
  printing?: boolean;
  onPrinted?: () => void;
  /** Held to the light: the paper brightens and the watermark shows through. */
  lit?: boolean;
  watermark?: React.ReactNode;
  stampRowRef?: React.Ref<HTMLDivElement>;
  headingLevel?: 1 | 2;
  /** What a recheck found no longer matches. Names only: the values aren't in here. */
  changes?: ChangedField[];
  /** Replaces the seal when the seal can't be trusted. */
  stampInstead?: React.ReactNode;
  /** Offer "Check this link now" beside web links. Only on a real desk, never on the sample or a verify page. */
  linkChecks?: boolean;
  /** On open work, the people who may attach evidence to a check. Left out, nothing can be attached here. */
  attach?: string[];
  /** Today on the desk, as YYYY-MM-DD. An approved exception holds through its last day and runs out after it. */
  today: string;
};

export function Receipt({
  receipt,
  companyName,
  view,
  plain,
  plainLabels,
  landing = false,
  printing = false,
  onPrinted,
  lit = false,
  watermark,
  stampRowRef,
  headingLevel = 1,
  changes,
  stampInstead,
  linkChecks = false,
  attach,
  today,
}: Props) {
  const label = (key: FieldKey) => plainLabels?.[key] ?? LABELS[key];
  const Title = headingLevel === 1 ? "h1" : "h2";
  const redacted = "redacted" in receipt ? receipt.redacted : null;
  const number = receipt.id.toUpperCase();
  const pulled = withdrawnAfterSigning(receipt);
  const signerName = receipt.approved_by && !isGap(receipt.approved_by) ? receipt.approved_by.name : "The approver";

  const nextStep = receipt.next;
  const stepDone = nextStepDone(receipt);
  // A go or no-go is a person's decision. It has no tool, checks or cost of its own, so those rows are left out rather than shown as missing.
  const decision = !!receipt.work.decides;
  // A rebuilt receipt says where each part came from. Whatever a pilot log claimed stays the log's words.
  const rebuilt = receipt.provenance === "rebuilt" ? receipt.rebuilt : undefined;
  const fromLog = rebuilt?.from === "pilot_log";
  const said = (key: string) => fromLog && rebuilt?.origins[key] === "log";
  const claims = rebuilt?.claims ?? {};
  const kindLabel = (id: string) => (id === NOT_SURE ? "Not sure yet" : (kinds.find((kind) => kind.id === id)?.label ?? id));
  const workNote = sentences(receipt.work.team, receipt.work.made_by && `Made by ${receipt.work.made_by.name}${fromLog ? ", says the pilot log" : ""}`);
  const metaLine = fromLog
    ? rebuilt!.dated
      ? `Rebuilt from the pilot log, row ${rebuilt!.row}, dated ${dateOnly(rebuilt!.dated)}.`
      : `Rebuilt from the pilot log, row ${rebuilt!.row}. The log gives no date.`
    : `${receipt.provenance === "rebuilt" ? "Rebuilt from records dated" : "Opened"} ${dateOnly(receipt.created_at)}.`;
  const budget = !isGap(receipt.cost) && receipt.cost ? receipt.cost.budget_usd : undefined;
  const overBudget = !isGap(receipt.cost) && receipt.cost && budget !== undefined && receipt.cost.total_usd !== undefined && receipt.cost.total_usd > budget;
  const added = (field: Addendum["field"]) => (receipt.addenda ?? []).filter((addendum) => addendum.field === field);
  const changeIn = (key: FieldKey) => {
    const found = changes?.filter((change) => change.field === key) ?? [];
    return found.length ? <Changed hidden={found.every((change) => change.private)} /> : null;
  };

  return (
    <article
      className={`paper paper--receipt${view === "public" ? " paper--verify" : ""}${landing ? " paper--hit" : ""}${printing ? " paper--printing" : ""}${lit ? " paper--lit" : ""}`}
      aria-labelledby="receipt-title"
      data-testid="receipt"
      onAnimationEnd={(event) => {
        if (event.target === event.currentTarget && event.animationName === "feed") onPrinted?.();
      }}
    >
      <span className="printhead" aria-hidden />
      {watermark}
      <header className="receipt-head">
        <p className="receipt-meta">{companyName}</p>
        {receipt.provenance === "rebuilt" && <p className="rebuilt-mark">Rebuilt copy</p>}
        {isTest(receipt) && (
          <p className="test-note" data-testid="test-note">
            <TestMark testId="test-mark-receipt" /> A test receipt. It shows Inkfast working. It isn&apos;t a real approval, and it can&apos;t go on a PDF, an email or a badge.
          </p>
        )}
        <Title id="receipt-title">{receipt.work.title}</Title>
        <p className="receipt-meta">
          Receipt <span className="figure">{number}</span>. {metaLine}
        </p>
      </header>

      <dl className="fields">
        <div data-field="work">
          <dt>{label("work")}</dt>
          <dd>
            {changeIn("work")}
            {plain?.summary ?? receipt.work.summary}
            {fromLog && !receipt.work.summary && <span className="muted">The pilot log gives no description.</span>}
            {workNote && <p className="field-note">{workNote}</p>}
            {receipt.work.output_url && (
              <p className="field-note">
                <a href={receipt.work.output_url}>Open the work itself</a>
              </p>
            )}
            {receipt.work.output && (
              <p className="field-note">
                The work itself: {receipt.work.output.name ?? "pasted text"}.{" "}
                {view === "owner" ? (
                  <>
                    <a href={`/api/desk/files/${receipt.work.output.sha256}`}>Download it</a>.{receipt.work.output.private ? " Private: hidden on verify links." : ""}
                  </>
                ) : (
                  `${companyName} holds it. A hash proves which contents were signed.`
                )}
              </p>
            )}
            {redacted?.output && <Hidden>The work itself is hidden by {companyName}. A hash proves which contents were signed.</Hidden>}
            {receipt.work.delivered_to && <p className="field-note">Sent to {receipt.work.delivered_to}.</p>}
            {receipt.work.filed_by && (
              <p className="field-note" data-testid="filed-by">
                Filed as a draft by {receipt.work.filed_by.agent}, an AI agent, {receipt.work.filed_by.via === "mcp" ? "through MCP" : "through the drop folder"}.
                {receipt.work.filed_by.suggested_risk && ` ${statedRisk(receipt)}`} The name {receipt.work.filed_by.agent} is reported by the agent itself.
              </p>
            )}
            {view === "owner" && receipt.work.asked && (
              <p className="field-note" data-testid="asked">
                What it was asked: {receipt.work.asked} Private: hidden on verify links.
              </p>
            )}
            {view === "owner" && receipt.work.account && (
              <div className="agent-account field-note" data-testid="agent-account">
                {(
                  [
                    ["given", "What it was given"],
                    ["inferred", "What it inferred, without being told"],
                    ["changed", "What it changed"],
                  ] as const
                ).map(([key, heading]) => (
                  <div key={key}>
                    <p className="field-main">{heading}</p>
                    {receipt.work.account![key].length ? (
                      <ul>
                        {receipt.work.account![key].map((line) => (
                          <li key={line}>{line}</li>
                        ))}
                      </ul>
                    ) : (
                      <p>Nothing, it says.</p>
                    )}
                  </div>
                ))}
                <p>This is the agent&apos;s own account. Private: hidden on verify links.</p>
              </div>
            )}
            {receipt.work.replaces && (
              <p className="field-note" data-testid="replaces">
                Replaces <a href={view === "owner" ? `/receipts/${receipt.work.replaces}` : `/verify/${receipt.work.replaces}`}>an earlier receipt</a>, which was withdrawn.
              </p>
            )}
            {receipt.work.parent_receipt && (
              <p className="field-note" data-testid="continues">
                Continues <a href={view === "owner" ? `/receipts/${receipt.work.parent_receipt}` : `/verify/${receipt.work.parent_receipt}`}>an earlier receipt</a>.
              </p>
            )}
            {receipt.work.handed_to && (
              <p className="field-note" data-testid="handed-to">
                Handed to {receipt.work.handed_to} next{receipt.work.filed_by ? `, as ${receipt.work.filed_by.agent} reported it` : ""}.
              </p>
            )}
          </dd>
        </div>

        {!decision && (
        <div data-field="made_with">
          <dt>{label("made_with")}</dt>
          <dd>
            {changeIn("made_with")}
            {isGap(receipt.made_with) ? (
              <Missing gap={receipt.made_with} />
            ) : (
              <ul className="stack">
                {receipt.made_with.map((tool) => (
                  <li key={tool.tool}>
                    <span className="field-main">{tool.model ?? tool.tool}</span>
                    {hasOrigin(tool) && (
                      <p className="field-note" data-testid="model-origin">
                        {originWords(tool, companyName)}
                      </p>
                    )}
                    {tool.used_for && <p className="field-note">{tool.used_for}</p>}
                  </li>
                ))}
              </ul>
            )}
            {said("made_with") && <p className="field-note">From the pilot log.</p>}
          </dd>
        </div>
        )}

        <div data-field="sources">
          <dt>{label("sources")}</dt>
          <dd>
            {changeIn("sources")}
            {isGap(receipt.sources) ? (
              <Missing gap={receipt.sources} />
            ) : (
              <ul className="line-list">
                {receipt.sources.map((source, index) => (
                  <li key={source.title}>
                    <CheckedShape checked={source.checked} />
                    <span>
                      {source.url ? <a href={source.url}>{source.title}</a> : source.title}
                      <span className="field-note block">
                        {fromLog
                          ? source.file
                            ? `Not checked on this desk. Matched by file name to a file you brought in, fingerprint ${source.file.sha256.slice(0, 4)} ${source.file.sha256.slice(4, 8)}. The file stays where you keep it.`
                            : "Not checked on this desk. From the pilot log."
                          : source.checked
                            ? `Checked by ${source.checked_by ?? "a reviewer"}.`
                            : "Not checked yet."}
                        {view === "owner" && source.private && !fromLog ? " Private: hidden on verify links." : ""}
                        {source.local && view === "owner"
                          ? isNetworkPath(source.local.path)
                            ? ` A file on another computer: ${source.local.path}. ${source.local.not_read ? "The signer chose not to open it over the network, so it has no fingerprint and a change to it can't be noticed." : source.local.sha256 ? "The signer let Inkfast open it over the network. Its fingerprint was taken when this was signed, and Inkfast watches it." : source.local.missing ? "It couldn't be found when this was signed." : source.local.too_big ? "It was too big to fingerprint when this was signed." : "Signing asks whether Inkfast may open it over the network to fingerprint it."} The path never shows on a verify link.`
                            : ` A file on this computer: ${source.local.path}. ${source.local.sha256 ? "Its fingerprint was taken when this was signed, and Inkfast watches it." : source.local.missing ? "It couldn't be found when this was signed." : source.local.too_big ? "It was too big to fingerprint when this was signed." : "Inkfast takes its fingerprint when this is signed, and watches it after."} The path never shows on a verify link.`
                          : ""}
                        {source.on_computer ? ` A file on ${companyName}'s computer. Its fingerprint was taken when this was signed.` : ""}
                        {source.on_network ? ` A file on another computer at ${companyName}. It was signed without being opened, so it has no fingerprint.` : ""}
                      </span>
                      {linkChecks && view === "owner" && source.url && !fromLog && !printing && <LinkCheck id={receipt.id} source={index} url={source.url} />}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            {added("source_changed").map((addendum) => (
              <SourceMoved key={addendum.hash} addendum={addendum} companyName={companyName} owner={view === "owner"} />
            ))}
            {claims.sources_checked && <p className="field-note">The pilot log says: &ldquo;{claims.sources_checked}&rdquo;. Nothing was checked on this desk.</p>}
            {redacted && redacted.sources > 0 && (
              <Hidden>
                {redacted.sources} private {redacted.sources === 1 ? "source" : "sources"} hidden by {companyName}.{" "}
                {redacted.sources_checked === redacted.sources
                  ? `${redacted.sources === 1 ? "It was" : "All were"} checked.`
                  : `${redacted.sources_checked} of ${redacted.sources} checked.`}
              </Hidden>
            )}
          </dd>
        </div>

        <div data-field="risk_tier">
          <dt>{label("risk_tier")}</dt>
          <dd>
            {changeIn("risk_tier")}
            {isGap(receipt.risk_tier) ? (
              <Missing gap={{ missing: true, reason: plain?.tier ?? receipt.risk_tier.reason }} />
            ) : (
              <>
                <span className="field-main">
                  <TierMark level={receipt.risk_tier.level} />
                </span>
                {rebuilt ? (
                  <>
                    <p className="field-note">
                      {receipt.risk_tier.rule} Worked out today by the {receipt.risk_tier.policy[0].toUpperCase()}
                      {receipt.risk_tier.policy.slice(1)} policy. No AI tool can change it.
                    </p>
                    {rebuilt.kind.how === "matched" && (
                      <p className="field-note">
                        The pilot log says &ldquo;{rebuilt.kind.word}&rdquo;. {rebuilt.kind.by} matched it to {kindLabel(receipt.work.kind)} on {dateOnly(rebuilt.kind.at)}.
                      </p>
                    )}
                    {rebuilt.kind.how === "by_name" && (
                      <p className="field-note">
                        The pilot log says &ldquo;{rebuilt.kind.word}&rdquo;, which matches {kindLabel(receipt.work.kind)} by name.
                      </p>
                    )}
                    {rebuilt.kind.how === "not_sure" && <p className="field-note">The pilot log says &ldquo;{rebuilt.kind.word}&rdquo;. Nobody has said which kind that is.</p>}
                    <p className="gap-note" data-testid="tier-when-it-ran">
                      <GapShape />
                      <span>
                        Missing when it ran
                        <span>
                          {rebuilt.tier_when_it_ran.reason}
                          {claims.tier ? ` The pilot log calls this ${claims.tier}. That isn't used: policy sets the tier.` : ""}
                        </span>
                      </span>
                    </p>
                  </>
                ) : (
                  <p className="field-note">
                    {plain?.tier ?? receipt.risk_tier.rule} Set by the {receipt.risk_tier.policy[0].toUpperCase()}
                    {receipt.risk_tier.policy.slice(1)} policy. No AI tool can change it.
                  </p>
                )}
              </>
            )}
          </dd>
        </div>

        {!decision && (
        <div data-field="checks">
          <dt>{label("checks")}</dt>
          <dd>
            {changeIn("checks")}
            {claims.checks ? (
              <ul className="line-list">
                <li>
                  <GapShape />
                  <span>
                    <span className="field-main">The pilot log says:</span> {claims.checks}
                    <span className="field-note block">Not rerun here, so it doesn&apos;t count as a check.</span>
                  </span>
                </li>
              </ul>
            ) : isGap(receipt.checks) ? (
              <Missing gap={receipt.checks} />
            ) : receipt.checks.length === 0 ? (
              <Missing gap={{ missing: true, reason: "No checks on record." }} />
            ) : (
              <ul className="line-list">
                {receipt.checks.map((check, index) => {
                  const { outcome, why } = outcomeOf(check, receipt, today);
                  const exception = exceptionOn(receipt, check.name, today);
                  return (
                  <li key={check.name} data-outcome={outcome}>
                    <OutcomeShape outcome={outcome} />
                    <span>
                      <span className="field-main" data-testid="check-outcome">{OUTCOME_WORD[outcome]}:</span> {plain?.checks?.[index] ?? check.name}
                      <span className="field-note block">
                        {!plain?.checks?.[index] && check.note ? `${check.note}${/[.!?]$/.test(check.note) ? "" : "."} ` : ""}
                        {exception ? (
                          <span className="block" data-testid="exception-note">
                            {exceptionNote(exception)}
                            {exception.renewals.map((renewal) => ` ${renewal.by} renewed it on ${dateOnly(renewal.at)}, until ${dateOnly(renewal.until)}.`).join("")}
                          </span>
                        ) : (
                          why && (
                            <span className="block" data-testid="outcome-why">
                              {why}
                            </span>
                          )
                        )}
                        <span data-testid="check-standing">{checkStanding(check, receipt.work.filed_by?.agent)}</span>
                        {(check.evidence ?? []).map((piece, at) => (
                          <span className="block" key={`${at}-${piece.at}`}>
                            <span data-testid="check-evidence">
                            {piece.private && view === "public" ? (
                              // The server sent only that it's there, who attached it and when. It still counts toward a pass.
                              <>Evidence attached (private). Attached by {piece.by}, {dateOnly(piece.at)}.</>
                            ) : (
                              <>
                                Evidence:{" "}
                                {piece.url ? (
                                  <a href={piece.url}>{piece.name ?? piece.url}</a>
                                ) : view === "owner" && piece.sha256 ? (
                                  <a href={`/api/desk/files/${piece.sha256}`}>{piece.name ?? "a file"}</a>
                                ) : (
                                  (piece.name ?? "a file kept by the company")
                                )}
                                {piece.sha256 ? `, fingerprint ${piece.sha256.slice(0, 4)} ${piece.sha256.slice(4, 8)}` : ""}. Attached by {piece.by}, {dateOnly(piece.at)}.
                                {view === "owner" && (piece.private ? " Private: the verify link only says it's attached." : ` Anyone with the verify link can see its ${piece.url ? "name and link" : "name"}.`)}
                              </>
                            )}
                            </span>
                            {attach && view === "owner" && attach.includes(piece.by) && (
                              <EvidencePrivacy id={receipt.id} check={index} piece={at} checkName={check.name} by={piece.by} hidden={!!piece.private} />
                            )}
                          </span>
                        ))}
                        {attach && view === "owner" && <EvidenceAttach id={receipt.id} check={index} people={attach} />}
                      </span>
                    </span>
                  </li>
                  );
                })}
              </ul>
            )}
          </dd>
        </div>
        )}

        <div data-field="approved_by">
          <dt>{isTest(receipt) ? "Signed, as a test" : label("approved_by")}</dt>
          <dd>
            {changeIn("approved_by")}
            {receipt.approved_by === null ? (
              <span className="field-main">{receipt.status === "withdrawn" ? "Not signed" : "Not signed yet"}</span>
            ) : isGap(receipt.approved_by) ? (
              <Missing
                gap={
                  claims.approved_by || claims.signed
                    ? {
                        missing: true,
                        reason: sentences(
                          claims.approved_by ? `No signature. The pilot log names ${claims.approved_by} as approver, but nothing was signed` : receipt.approved_by.reason,
                          claims.signed && `The pilot log marks it \u201c${claims.signed}\u201d. That isn't a signature`,
                        ),
                      }
                    : receipt.approved_by
                }
              />
            ) : (
              <>
                <span className="field-main">{receipt.approved_by.name}</span>
                <p className="field-note">{sentences(receipt.approved_by.role, dateTime(receipt.approved_by.at), pulled && "Withdrawn later")}</p>
                {(receipt.approved_by.exceptions ?? []).length > 0 && (
                  <p className="field-note" data-testid="signed-with-exceptions">
                    {receipt.approved_by.exceptions!.length === 1 ? "Signed with one check approved as an exception." : `Signed with ${receipt.approved_by.exceptions!.length} checks approved as exceptions.`} Each one says why, and until when.
                  </p>
                )}
              </>
            )}
          </dd>
        </div>

        {!decision && (
        <div data-field="cost">
          <dt>{label("cost")}</dt>
          <dd>
            {changeIn("cost")}
            {redacted?.cost ? (
              !changeIn("cost") && <Hidden>Hidden by {companyName}.</Hidden>
            ) : isGap(receipt.cost) ? (
              <Missing gap={receipt.cost} />
            ) : receipt.cost ? (
              <>
                <CostTotal cost={receipt.cost} />
                {said("cost") && <p className="field-note">From the pilot log.</p>}
                <CostNote cost={receipt.cost} owner={view === "owner"} />
                {view === "owner" && overBudget && budget !== undefined && receipt.cost.total_usd !== undefined && (
                  <p className="gap-note">
                    <AlertShape />
                    <span>
                      Over budget
                      <span>
                        {money(receipt.cost.total_usd - budget)} over its {money(budget)} budget.
                      </span>
                    </span>
                  </p>
                )}
              </>
            ) : null}
            {added("cost").map((addendum) => (
              <AddedAfter key={addendum.hash} addendum={addendum} companyName={companyName} owner={view === "owner"} />
            ))}
          </dd>
        </div>
        )}

        <div data-field="outcome">
          <dt>{decision ? "Decision" : label("outcome")}</dt>
          <dd>
            {changeIn("outcome")}
            {redacted?.outcome ? (
              !changeIn("outcome") && <Hidden>Hidden by {companyName}.</Hidden>
            ) : isGap(receipt.outcome) ? (
              <Missing gap={receipt.outcome} />
            ) : receipt.outcome ? (
              <>
                {decision ? (
                  <>
                    {receipt.work.decision && <span className="field-main">{receipt.work.decision === "go" ? "Go." : "No-go."} </span>}
                    {receipt.outcome.summary ?? (receipt.work.decision ? "" : "No decision was written down.")}
                  </>
                ) : (
                  (plain?.outcome ?? outcomeWords(receipt.outcome))
                )}
                {view === "owner" && receipt.outcome.private && <p className="field-note">Private: hidden on verify links.</p>}
              </>
            ) : added("outcome").length === 0 ? (
              <span className="muted">Not known yet.</span>
            ) : null}
            {[...added("outcome"), ...added("update")].map((addendum) => (
              <AddedAfter key={addendum.hash} addendum={addendum} companyName={companyName} owner={view === "owner"} />
            ))}
          </dd>
        </div>

        <div data-field="next">
          <dt>{label("next")}</dt>
          <dd>
            {changeIn("next")}
            {nextStep === null ? (
              receipt.status === "recorded" && !isGap(receipt.risk_tier) ? (
                <ClosedNote shape={<StatusShape status="recorded" />} title="Recorded" note={`Nothing next. The ${receipt.risk_tier.policy[0].toUpperCase()}${receipt.risk_tier.policy.slice(1)} policy doesn't ask for a signature on this.`} />
              ) : receipt.status === "withdrawn" ? (
                <span className="muted">Nothing. This work was withdrawn.</span>
              ) : (
                <span className="muted">Whoever signs sets this.</span>
              )
            ) : isGap(nextStep) ? (
              <>
                <Missing gap={nextStep} />
                {claims.next && <p className="field-note">The pilot log says: {claims.next}</p>}
              </>
            ) : isFinished(nextStep) ? (
              <ClosedNote shape={<FinishedShape />} title="Finished" note={pulled ? `${signerName} closed this when signing. It was withdrawn later.` : `Nothing happens next. ${signerName} closed this when signing.`} />
            ) : (
              <>
                <span className="field-main">{plain?.next ?? nextStep.action}</span>
                <p className="field-note">{pulled ? "This was the plan when it was signed. It's no longer in force, because the work was withdrawn." : ownerLine(nextStep)}</p>
                {!pulled && stepDone && (
                  <p className="closed-note" data-testid="next-step-done">
                    <FinishedShape />
                    <span>
                      <span className="field-main">
                        Next step done by {stepDone.by} on {dateOnly(stepDone.at)}.
                      </span>
                      <span className="field-note block">Added later. What was signed hasn&apos;t changed.</span>
                    </span>
                  </p>
                )}
              </>
            )}
          </dd>
        </div>

        <div data-field="stamp" className="stamp-row" ref={stampRowRef}>
          <dt>{label("stamp")}</dt>
          <dd>
            {stampInstead ? (
              stampInstead
            ) : fromLog ? (
              <>
                <span className="muted">
                  Can&apos;t be stamped. A rebuilt receipt shows what a pilot left behind. New work gets a receipt of its own.
                </span>
                {view === "owner" && (
                  <p className="field-note">
                    <a href="/receipts/new">Make a receipt for new work</a>
                  </p>
                )}
                {claims.status && <p className="field-note">The pilot log calls its status &ldquo;{claims.status}&rdquo;. Inkfast works out the status itself.</p>}
              </>
            ) : pulled && receipt.stamp && receipt.withdrawn ? (
              <>
                <CancelledSeal stamp={receipt.stamp} signer={signerName} withdrawnOn={receipt.withdrawn.at} />
                <p className="gap-note">
                  <StatusShape status="withdrawn" />
                  <span>
                    Withdrawn after signing
                    <span>
                      {receipt.withdrawn.by}, {dateOnly(receipt.withdrawn.at)}. Fingerprint when signed: <span className="figure">{fingerprint(receipt.stamp.digest)}</span>
                    </span>
                  </span>
                </p>
              </>
            ) : receipt.stamp ? (
              <>
                <Seal stamp={receipt.stamp} landing={landing} test={isTest(receipt)} />
                <p className="field-note">
                  Tamper-evident fingerprint: <span className="figure">{fingerprint(receipt.stamp.digest)}</span>
                </p>
              </>
            ) : (
              <>
                {receipt.status === "waiting" && <span className="seal-slot" aria-hidden />}
                <span className="muted">{receipt.status === "withdrawn" ? "Withdrawn. Nobody signed this receipt." : "Not stamped yet."}</span>
              </>
            )}
          </dd>
        </div>
      </dl>
    </article>
  );
}
