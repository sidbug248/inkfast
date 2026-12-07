import { plural } from "./format";
import { signingProblem } from "./policy";
import { isStep, nextStepDone, type Preset, type Receipt } from "./types";

/**
 * What a receipt is waiting on one person for. "Me" is the name picked at the desk on this computer, not a login,
 * so this only sorts the desk. It never decides who may sign: the server checks that again when someone signs.
 *
 * - sign: it's waiting for a signature, and policy lets this person give it.
 * - fix: a check failed and this person owns the fix.
 * - next: it's signed, and this person owns what happens next, and nobody has marked it done.
 */
export type WaitingFor = "sign" | "fix" | "next";

type Signer = { name: string; can_sign: boolean };

export function waitingFor(receipt: Receipt, me: string, people: Signer[], preset: Preset): WaitingFor | null {
  if (!me || receipt.withdrawn || receipt.provenance === "rebuilt") return null;
  const owns = isStep(receipt.next) && receipt.next.owner === me;
  if (receipt.status === "needs_fix") return owns ? "fix" : null;
  if (receipt.status === "waiting") return signingProblem(receipt, me, people, preset) === null ? "sign" : null;
  // A next step someone marked done isn't waiting on anyone. An undo puts it back.
  if (receipt.status === "stamped") return owns && !nextStepDone(receipt) ? "next" : null;
  return null;
}

export type WaitingOn = Record<WaitingFor, Receipt[]>;

export function waitingOn(receipts: Receipt[], me: string, people: Signer[], preset: Preset): WaitingOn {
  const found: WaitingOn = { sign: [], fix: [], next: [] };
  for (const receipt of receipts) {
    const why = waitingFor(receipt, me, people, preset);
    if (why) found[why].push(receipt);
  }
  return found;
}

/** One plain line: "Waiting on Grace Lindqvist this week: 2 to sign and 1 next step to take." Nothing waiting says so. */
export function waitingWords(found: WaitingOn, me: string, when = "this week"): string {
  const parts = [
    found.sign.length && `${found.sign.length} to sign`,
    found.fix.length && `${found.fix.length} to fix`,
    found.next.length && `${found.next.length} ${plural(found.next.length, "next step", "next steps")} to take`,
  ].filter(Boolean) as string[];
  if (!parts.length) return `Nothing ${when} is waiting on ${me}.`;
  const list = parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;
  return `Waiting on ${me} ${when}: ${list}.`;
}
