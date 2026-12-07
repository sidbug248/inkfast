// The sample pilot folder the rescue tests bring in, read the way the browser reads it: names, folders,
// sizes and fingerprints for every file, and the bytes of the spreadsheets only.
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { groupOf } from "../../src/lib/rescue-import";

export const PILOT_FOLDER = join("tests", "fixtures", "invoice-pilot");

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });
}

export type PilotBody = {
  pilot: Record<string, unknown>;
  files: { name: string; folder: string; size: number; sha256: string; group: string; media_type?: string }[];
  csvs: { name: string; folder: string; base64: string; read_as?: string }[];
  answers?: Record<string, unknown>;
  by?: string;
};

/** Everything in the sample folder, as a request body. Pass overrides for the parts a test is about. */
export function pilotBody(over: Partial<PilotBody> = {}): PilotBody {
  const paths = walk(PILOT_FOLDER).sort();
  const files = paths.map((path) => {
    const bytes = readFileSync(path);
    const parts = relative(PILOT_FOLDER, path).split(sep);
    const name = parts.pop()!;
    const folder = ["invoice-pilot", ...parts].join("/");
    return { name, folder, size: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex"), group: groupOf(name, folder) as string };
  });
  const csvs = paths
    .filter((path) => path.endsWith(".csv"))
    .map((path) => {
      const parts = relative(PILOT_FOLDER, path).split(sep);
      const name = parts.pop()!;
      return { name, folder: ["invoice-pilot", ...parts].join("/"), base64: readFileSync(path).toString("base64") };
    });
  return {
    pilot: { name: "Invoice Coding Assistant", purpose: "Code supplier invoices to the right account, so accounts payable can close the month faster.", team: "Finance", lead: "Dana Okafor", budget: "3000" },
    files,
    csvs,
    answers: {},
    ...over,
  };
}

export const csvBody = (name: string, text: string, readAs?: string) => ({ name, folder: "pilot", base64: Buffer.from(text, "utf8").toString("base64"), ...(readAs ? { read_as: readAs } : {}) });
