import type { FieldKey } from "./types";

/** One thing that no longer matches. It names the part and never holds its value. */
export type ChangedField = { field: FieldKey | null; name: string; private: boolean };

/** What the server found when it rechecked a receipt just now. Nothing but a full match is ever a yes. */
export type VerifyResult =
  | { state: "unsigned" }
  | { state: "withdrawn"; afterSigning?: boolean }
  | { state: "ok"; pinned: boolean; hiddenDetails: number }
  | { state: "changed"; changes: ChangedField[] }
  | { state: "wrong"; link: string };

/** "the cost" or "a source and the cost", for a sentence. */
export function listOfChanges(names: string[]) {
  const unique = [...new Set(names)];
  if (unique.length < 2) return unique[0] ?? "";
  return `${unique.slice(0, -1).join(", ")} and ${unique[unique.length - 1]}`;
}
