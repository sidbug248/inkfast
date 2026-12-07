import { missingBehind } from "./backing";
import { dateOnly } from "./format";
import { isFinished, isGap, isStep, nextStepDone, type PlainEntry, type PublicReceipt, type TierLevel } from "./types";
import { listOfChanges, type VerifyResult } from "./verification";
import { exceptionsOf, tallyOf } from "./outcome";

/**
 * The plain-language version of what a verify visitor reads on the left. Written for about a
 * fourth-grade reading level, and built only from the redacted receipt.
 */
export function plainVerifyFacts(receipt: PublicReceipt, companyName: string, result: VerifyResult, today: string) {
  const signer = receipt.status === "stamped" && receipt.approved_by && !isGap(receipt.approved_by) ? receipt.approved_by : null;
  // Only a yes can say who sent it. On anything else, that's the very thing in doubt.
  const note = result.state === "ok" ? `${companyName} sent you this receipt. You do not need an account to read it.` : "You do not need an account to read this.";
  const question = "Can I trust this work?";

  if (result.state === "changed") {
    const secret = result.changes.filter((change) => change.private).map((change) => change.name);
    const open = result.changes.filter((change) => !change.private).map((change) => change.name);
    return {
      question,
      answer: "No. Someone changed this after it was signed.",
      note,
      facts: [
        "What is saved now is not what was signed.",
        ...(secret.length ? [`A private part changed: ${listOfChanges(secret)}. ${companyName} keeps it private, so it is not on this page.`] : []),
        ...(open.length ? [`This part changed: ${listOfChanges(open)}.`] : []),
        `Ask ${companyName} before you use it.`,
      ],
    };
  }
  if (result.state === "wrong") {
    return {
      question,
      answer: "No. This is not the receipt you were sent.",
      note,
      facts: ["Your link has a code from when it was shared. The code on this receipt is different now.", `Someone may have changed it and signed it again. Ask ${companyName} before you use it.`],
    };
  }
  if (result.state === "withdrawn") {
    const gone = receipt.withdrawn;
    if (result.afterSigning) {
      return {
        question,
        answer: "No. This work was taken back.",
        note,
        facts: [
          ...(gone ? [`${gone.by} took it back on ${dateOnly(gone.at)}.${signer ? ` ${signer.name} had signed it first.` : ""}`, `Why: ${gone.reason}`] : []),
          "What was signed is still below. It has not been changed.",
          "Inkfast writes down the name picked at the desk. It can't yet prove who was at the keyboard.",
          `Ask ${companyName} what took its place.`,
        ],
      };
    }
    return {
      question,
      answer: "No. This work was taken back.",
      note,
      facts: [...(gone ? [`${gone.by} took it back on ${dateOnly(gone.at)}. No one signed it.`, `Why: ${gone.reason}`] : []), `Ask ${companyName} what took its place.`],
    };
  }

  const checks = isGap(receipt.checks) ? [] : receipt.checks;
  const tally = tallyOf(receipt, today);
  const exceptions = result.state === "ok" ? exceptionsOf(receipt, today) : [];
  const tier = !isGap(receipt.risk_tier) ? receipt.risk_tier.level : null;
  const anyHidden = receipt.redacted.sources > 0 || receipt.redacted.cost || receipt.redacted.outcome || receipt.redacted.output || !!receipt.redacted.evidence;

  const TIER: Record<TierLevel, string> = {
    low: "This work is low risk. The person who made it can sign it.",
    medium: "This work is medium risk. Someone else has to check it before it is signed.",
    high: "This work is high risk. A named person has to sign it. No AI tool can change that.",
  };

  const facts: string[] = [];
  if (signer) {
    facts.push(`${signer.name} said yes to this work on ${dateOnly(signer.at)}.${signer.role ? ` ${signer.name.split(" ")[0]} is the ${signer.role}.` : ""}`);
  } else {
    facts.push(`No one has signed this yet. Ask ${companyName} before you use it.`);
  }
  const missing = missingBehind(receipt);
  const moved = result.state === "ok" ? (receipt.addenda ?? []).filter((addendum) => addendum.field === "source_changed") : [];
  for (const addendum of moved) {
    const value = "value" in addendum ? (addendum.value as { title: string; now: string | null }) : null;
    facts.push(value ? `${value.title} ${value.now === null ? "is gone" : "changed"} since it was signed. We noticed on ${dateOnly(addendum.at)}.` : `Something private it was based on changed since it was signed.`);
  }
  const thin = result.state === "ok" && (missing.sources || missing.checks);
  if (thin && missing.sources) facts.push("No one wrote down where this work came from.");
  if (thin && missing.checks) facts.push("No one wrote down any checks on this work.");
  if (result.state === "ok" && signer && signer.name === receipt.work.made_by?.name) facts.push("The person who made it also signed it. For work this low in risk, that is allowed.");
  if (result.state === "ok") {
    facts.push(result.pinned ? "We checked it just now. Nothing has changed since it was signed." : "We checked it just now. It still matches its stamp.");
    facts.push("Inkfast writes down the name picked at the desk. It can't yet prove who was at the keyboard.");
  }
  if (tier) facts.push(TIER[tier]);
  if (checks.length) {
    const tests = (count: number) => `${count} ${count === 1 ? "test" : "tests"}`;
    if (tally.pass === checks.length) facts.push(`It passed all ${tests(checks.length)}, with proof attached.`);
    else if (tally.pass) facts.push(`It passed ${tally.pass} of ${tests(checks.length)}, with proof attached.`);
    if (tally.unknown === checks.length) facts.push(`None of its ${tests(checks.length)} has proof attached, so we can't tell if ${checks.length === 1 ? "it" : "they"} passed.`);
    else if (tally.unknown) facts.push(`For ${tests(tally.unknown)}, there is no proof attached, so we can't tell.`);
    if (tally.not_applicable) facts.push(`${tests(tally.not_applicable)} did not apply to this work.`);
    if (receipt.redacted.evidence) facts.push(`Some of the proof is private. This page says it is there, but not what it is.`);
  }
  for (const exception of exceptions) {
    const what = "A check did not pass";
    facts.push(
      exception.current && exception.until
        ? `${what}, and ${exception.signer} signed anyway. That is allowed until ${dateOnly(exception.until)}.`
        : `${what}, and ${exception.signer} signed anyway. That was only allowed for a while, and the time is up. Ask ${companyName} about it.`,
    );
  }
  if (isFinished(receipt.next)) facts.push("This work is done. Nothing else needs to happen.");
  const stepDone = result.state === "ok" && isStep(receipt.next) && !receipt.withdrawn ? nextStepDone(receipt) : null;
  if (stepDone) facts.push(`Its next step was marked done on ${dateOnly(stepDone.at)}.`);
  if (result.state === "ok" && receipt.addenda?.length) facts.push("Anything marked added later came after it was signed. The signature does not cover it.");
  if (anyHidden) facts.push(`${companyName} kept some things private. They are not on this page.`);

  const answer = !signer
    ? "Not yet. No one has signed it."
    : moved.length
      ? "Signed, but what it was based on has changed since."
      : exceptions.some((exception) => !exception.current)
      ? "Signed, but an exception on it has run out."
      : thin
      ? `Signed, but no one wrote down ${missing.sources && missing.checks ? "what it was based on or how it was checked" : missing.sources ? "what it was based on" : "how it was checked"}.`
      : "Yes. A real person signed it.";
  return { question, answer, note, facts };
}

/** A plain-language entry with anything the verify link hides removed, so it can never leak there. */
export function redactPlain(entry: PlainEntry | undefined, redacted: PublicReceipt["redacted"]): PlainEntry | undefined {
  if (!entry) return undefined;
  const { outcome, ...rest } = entry;
  return redacted.outcome ? rest : { ...rest, outcome };
}
