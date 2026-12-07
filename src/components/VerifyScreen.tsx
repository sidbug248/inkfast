"use client";

import { isTest } from "@/lib/policies";
import { useState } from "react";
import { demo, useDemo } from "@/lib/demo-store";
import { missingBehind, missingWords } from "@/lib/backing";
import { dateOnly, dateTime, plural, setTimeZone } from "@/lib/format";
import { plainVerifyFacts } from "@/lib/plain-verify";
import { isFinished, isGap, isStep, nextStepDone, type SourceChange, type FieldKey, type PlainEntry, type PublicReceipt } from "@/lib/types";
import { usePrintOnce } from "@/lib/use-print-once";
import { listOfChanges, type VerifyResult } from "@/lib/verification";
import { exceptionsOf, tallyOf, tallyWords } from "@/lib/outcome";
import { CheckFile } from "./CheckFile";
import { HoldButton } from "./HoldButton";
import { BrokenSeal, StatusShape, Wordmark, TestMark } from "./Marks";
import { Receipt } from "./Receipt";
import { ThemeToggle } from "./ThemeToggle";
import { Watermark } from "./Watermark";

function VerifyFrame({ children, companyName }: { children: React.ReactNode; companyName: string }) {
  return (
    <div className="verify">
      <a className="skip-link" href="#main">
        Skip to main content
      </a>
      <header className="topbar no-print">
        <span className="wordmark">
          <Wordmark />
          Inkfast
        </span>
        <div className="topbar-end">
          <ThemeToggle />
        </div>
      </header>
      <main id="main" className="verify-main" tabIndex={-1}>
        {children}
      </main>
      <footer className="verify-footer no-print">
        <p>Questions about this work? Ask {companyName}. Inkfast is free and open source under the Apache 2.0 license.</p>
      </footer>
    </div>
  );
}

/** Something went wrong reading the receipt. That can only ever be a no. */
export function VerifyCantCheck() {
  return (
    <VerifyFrame companyName="whoever sent you this link">
      <section className="verify-verdict" aria-labelledby="verify-answer">
        <div>
          <p className="question">Can I rely on this work?</p>
          <h1 id="verify-answer" className="answer answer--long">
            No. This receipt can&apos;t be checked right now.
          </h1>
        </div>
        <ul className="verify-facts">
          <li>Something went wrong reading it, so Inkfast won&apos;t say yes.</li>
          <li>Ask whoever sent you this link before you rely on this work.</li>
        </ul>
      </section>
    </VerifyFrame>
  );
}

/** Only ever receives the redacted receipt. It imports no sample data of its own. */
type Props = {
  receipt: PublicReceipt;
  companyName: string;
  timeZone: string;
  /** Larkmoor, the made-up company. It says so on the page. */
  sample: boolean;
  /** What the server found when it rechecked this just now. */
  result: VerifyResult;
  /** Already redacted: whatever the verify link hides is not in here either. */
  plain?: PlainEntry;
  plainLabels?: Record<FieldKey, string>;
  /** The signed receipt that replaced this one, if it was withdrawn and replaced. */
  replacement?: { id: string; title: string; by: string; at: string; digest: string };
  /** Fingerprints of the PDFs stamped with this receipt, for "Check a file". Hashes only. */
  copies?: string[];
  /** Today at the company, as YYYY-MM-DD. An approved exception runs out after its last day. */
  today: string;
};

const NAME_FACT = "Inkfast records the name chosen at the desk. It can't yet prove who was at the keyboard.";
const ANSWER: Record<VerifyResult["state"], string> = {
  ok: "Yes. A named person signed it.",
  unsigned: "Not yet. Nobody has signed it.",
  changed: "No. This receipt changed after it was signed.",
  wrong: "No. This isn't the receipt you were sent.",
  withdrawn: "No. This work was withdrawn.",
};

const groupFingerprint = (value: string) =>
  value
    .slice(0, 24)
    .replace(/(.{8})(?=.)/g, "$1 ")
    .trim();

export function VerifyScreen({ receipt, companyName, timeZone, sample, result, plain: plainEntry, plainLabels, replacement, copies = [], today }: Props) {
  setTimeZone(timeZone);
  // A verify page keeps its usual wording until the visitor chooses plain language.
  const { sound, plain: chosen } = useDemo();
  const plain = chosen ?? false;
  const { printing, onPrinted } = usePrintOnce(receipt.id, sound);
  const [lit, setLit] = useState(false);
  const easy = plain ? plainVerifyFacts(receipt, companyName, result, today) : null;
  const signer = receipt.approved_by && !isGap(receipt.approved_by) ? receipt.approved_by : null;
  const checks = isGap(receipt.checks) ? [] : receipt.checks;
  // Every check's label, worked out now: a pass needs evidence, and an approved exception runs out.
  const tally = tallyOf(receipt, today);
  const exceptions = exceptionsOf(receipt, today);
  const checkFacts = checks.length > 0 && [
    `Checks: ${tallyWords(tally)}.`,
    tally.unknown > 0 && "A check shows as a pass only with evidence attached. Without it, it shows as unknown.",
  ];
  // Checks an AI agent reported with nothing attached to back them.
  const claims = checks.filter((check) => (check.claimed || check.by === receipt.work.filed_by?.agent) && !check.evidence?.length).length;
  const tier = !isGap(receipt.risk_tier) ? receipt.risk_tier : null;
  const ok = result.state === "ok";
  const digest = receipt.stamp?.digest;
  // A signature with nothing on record behind it is still a signature, and never a plain yes.
  const missing = missingBehind(receipt);
  const thin = ok ? missingWords(missing) : "";
  // A source file that changed on the company's computer after signing. The seal still matches; the ground moved.
  const moved = ok ? (receipt.addenda ?? []).filter((addendum) => addendum.field === "source_changed") : [];
  // A next step a person marked done since. Added later, so the signature doesn't cover it, and it says so below.
  const stepDone = ok && isStep(receipt.next) ? nextStepDone(receipt) : null;
  // An approved exception that has since run out. Never a plain yes.
  const lapsed = ok && exceptions.some((exception) => !exception.current);
  const exceptionFacts = exceptions.map((exception) => {
    const why = exception.reason ? ` Why: ${exception.reason.replace(/([^.!?])$/, "$1.")}` : "";
    const when = exception.current ? `It holds until ${dateOnly(exception.until!)}.` : `It held until ${dateOnly(exception.until!)} and has run out, so it counts as a fail until someone at ${companyName} renews it.`;
    return `${exception.signer} approved \u201c${exception.check}\u201d as an exception, though it didn't pass.${why} ${when}`;
  });

  const facts = (): React.ReactNode[] => {
    switch (result.state) {
      case "ok": {
        const hidden = result.hiddenDetails;
        const including = hidden ? `, including the ${hidden} private ${plural(hidden, "detail", "details")} hidden here` : "";
        return [
          signer && (
            <>
              Signed by <span className="field-main">{signer.name}</span>
              {signer.role ? `, ${signer.role},` : ""} on {dateTime(signer.at)}.
            </>
          ),
          signer && signer.name === receipt.work.made_by?.name && `The person who made it also signed it. Their policy allows that for ${tier?.level ?? "this"}-risk work, so nobody else had to sign.`,
          moved.length
            ? `Rechecked just now. The receipt itself hasn't changed since it was signed${including}. ${moved.length === 1 ? "A source it was based on has" : "Sources it was based on have"}, below.`
            : result.pinned
            ? `Rechecked just now. Nothing has changed since it was signed${including}.`
            : `Rechecked just now. What's stored matches its stamp${including}. This link doesn't carry a fingerprint, so it can't tell if the whole receipt was rewritten.`,
          ...moved.map((addendum) => {
            const value = "value" in addendum ? (addendum.value as SourceChange) : null;
            if (value?.link) {
              const what = value.now === null ? `${value.title}, a web page, is gone` : `${value.title}, a web page, is different from when it was checked on ${dateOnly(value.link.last_checked)}`;
              return `${what}. Someone at ${companyName} checked the link on ${dateTime(addendum.at)}, after this was signed. Ask ${companyName} whether the work still stands.`;
            }
            const what = value ? (value.now === null ? `${value.title} can't be found on ${companyName}'s computer any more` : `${value.title} changed on ${companyName}'s computer`) : "A private source changed";
            return `${what} after this was signed. Inkfast noticed on ${dateTime(addendum.at)}. Ask ${companyName} whether the work still stands.`;
          }),
          missing.sources && "Nobody recorded what this work was based on, so there are no sources to look at.",
          missing.checks && "Nobody recorded any checks, so nothing here says the work was tested before it was signed.",
          NAME_FACT,
          tier && `Their policy rates this work as ${tier.level} risk. No AI tool can change that.`,
          ...(checkFacts || []),
          ...exceptionFacts,
          lapsed && `Ask ${companyName} whether the work still stands.`,
          claims > 0 && `${claims === checks.length ? (claims === 1 ? "That check is" : "Those checks are") : `${claims} of them ${claims === 1 ? "is" : "are"}`} an AI agent's own claim, with no evidence attached.`,
          isFinished(receipt.next) && "This work is finished. Nothing happens next.",
          stepDone && `Its next step was marked done by ${stepDone.by} on ${dateTime(stepDone.at)}.`,
          (receipt.addenda ?? []).some((addendum) => addendum.field !== "source_changed") && "Updates marked added later came after the signature, so it doesn't cover them.",
        ];
      }
      case "changed": {
        const secret = result.changes.filter((change) => change.private).map((change) => change.name);
        const open = result.changes.filter((change) => !change.private).map((change) => change.name);
        return [
          signer ? `${signer.name} signed it on ${dateOnly(signer.at)}, but what's stored now doesn't match what was signed.` : "What's stored now doesn't match what was signed.",
          secret.length > 0 && `A private detail changed: ${listOfChanges(secret)}. ${companyName} kept it private, so it isn't shown here.`,
          open.length > 0 && `This changed: ${listOfChanges(open)}.`,
          `Ask ${companyName} before you rely on this work.`,
        ];
      }
      case "wrong":
        return [
          "The link you were given holds a fingerprint from when it was shared. This receipt's fingerprint is different now.",
          `It may have been rewritten and signed again. Ask ${companyName} what changed before you rely on it.`,
        ];
      case "withdrawn":
        if (result.afterSigning) {
          return [
            receipt.withdrawn && `${receipt.withdrawn.by} withdrew it on ${dateOnly(receipt.withdrawn.at)}, after ${signer?.name ?? "someone"} signed it${signer ? ` on ${dateOnly(signer.at)}` : ""}.`,
            receipt.withdrawn && `Their reason: ${receipt.withdrawn.reason}${/[.!?]$/.test(receipt.withdrawn.reason) ? "" : "."}`,
            "What was signed is still below, unchanged, so you can see what you were sent.",
            NAME_FACT,
            !replacement && `Ask ${companyName} which receipt replaced it.`,
          ];
        }
        return [
          receipt.withdrawn && `${receipt.withdrawn.by} withdrew it on ${dateOnly(receipt.withdrawn.at)}, before anyone signed it.`,
          receipt.withdrawn && `Their reason: ${receipt.withdrawn.reason}${/[.!?]$/.test(receipt.withdrawn.reason) ? "" : "."}`,
          `Ask ${companyName} which receipt replaced it.`,
        ];
      default:
        return [
          `Ask ${companyName} before you rely on this work.`,
          tier && `Their policy rates this work as ${tier.level} risk. No AI tool can change that.`,
          ...(checkFacts || []),
          (receipt.redacted.sources > 0 || receipt.redacted.cost || receipt.redacted.outcome || receipt.redacted.output || !!receipt.redacted.evidence) && <>{companyName} kept some details private. They aren&apos;t on this page at all.</>,
        ];
    }
  };

  const stampInstead =
    result.state === "changed" || result.state === "wrong" ? (
      <>
        <BrokenSeal />
        <p className="field-main">{result.state === "changed" ? "Does not match" : "Not the fingerprint in your link"}</p>
        <p className="field-note">
          {result.state === "changed" ? "Fingerprint when signed: " : "Your link: "}
          <span className="figure">{groupFingerprint(result.state === "changed" ? (digest ?? "") : result.link)}</span>
        </p>
      </>
    ) : result.state === "withdrawn" && !result.afterSigning ? (
      <p className="gap-note">
        <StatusShape status="withdrawn" />
        <span>
          Withdrawn
          <span>Nobody signed this receipt.</span>
        </span>
      </p>
    ) : undefined;

  return (
    <VerifyFrame companyName={companyName}>
      <section className="verify-verdict" aria-labelledby="verify-answer">
        {sample && <p className="verify-tag">Sample data. {companyName} is a made-up company.</p>}
        {isTest(receipt) && (
          <p className="verify-tag test-note" data-testid="verify-test">
            <TestMark testId="test-mark-verify" /> A test receipt. Someone at {companyName} was trying Inkfast out. It isn&apos;t a real approval of anything.
          </p>
        )}
        <div>
          <p className="question">{easy ? easy.question : "Can I rely on this work?"}</p>
          <h1 id="verify-answer" className="answer answer--long" data-verdict={result.state} data-thin={thin ? "" : undefined} data-moved={moved.length ? "" : undefined} data-lapsed={lapsed ? "" : undefined}>
            {isTest(receipt) && ok ? "Only as a test. It checks out, and it isn't a real approval." : easy ? easy.answer : moved.length ? (new Set(moved.map((addendum) => ("value" in addendum ? (addendum.value as SourceChange).source : addendum.hash))).size === 1 ? "Signed against a source that has since changed." : "Signed against sources that have since changed.") : lapsed ? "Signed, but an approved exception on it has run out." : thin ? `Signed, but nobody recorded ${thin === "checks" ? "any checks" : `its ${thin}`}.` : ANSWER[result.state]}
          </h1>
        </div>
        <p className="verify-note">{easy ? easy.note : ok ? `${companyName} shared this receipt with you. You don't need an account to check it.` : "You don't need an account to check this."}</p>
        <label className="toggle">
          <input type="checkbox" role="switch" data-plain-toggle checked={plain} onChange={(event) => demo.setPref("plain", event.target.checked)} />
          <span>
            Plain language <span className="toggle-state" aria-hidden>{plain ? "on" : "off"}</span>
          </span>
        </label>
        <ul className="verify-facts">
          {easy
            ? easy.facts.map((fact) => <li key={fact}>{fact}</li>)
            : facts()
                .filter(Boolean)
                .map((fact, index) => <li key={index}>{fact}</li>)}
        </ul>
        {replacement && (
          <p className="verify-replaced" data-testid="replaced-by">
            {companyName} replaced it with a newer receipt, which {replacement.by} signed on {dateOnly(replacement.at)}. <a href={`/verify/${replacement.id}?fp=${replacement.digest}`}>See the receipt that replaced it</a>
          </p>
        )}
        {ok && digest && <HoldButton lit={lit} onChange={setLit} digest={digest} />}
        {receipt.stamp && (
          <p>
            <a href={`/verify/${receipt.id}/proof.json`}>Check it yourself</a>
          </p>
        )}
        {receipt.stamp && copies.length > 0 && <CheckFile id={receipt.id} digest={receipt.stamp.digest} copies={copies} companyName={companyName} />}
      </section>

      <Receipt
        receipt={receipt}
        companyName={companyName}
        view="public"
        headingLevel={2}
        today={today}
        printing={printing}
        onPrinted={onPrinted}
        plain={plain ? plainEntry : undefined}
        plainLabels={plain ? plainLabels : undefined}
        lit={lit}
        watermark={ok && digest ? <Watermark digest={digest} /> : null}
        changes={result.state === "changed" ? result.changes : undefined}
        stampInstead={stampInstead}
      />
    </VerifyFrame>
  );
}
