// Where the desk keeps its data. Always inside this project folder, and it refuses to be anywhere else.
import { isAbsolute, join, relative, resolve } from "node:path";
import { envOf } from "../lib/env.mjs";

/** @returns {string} The absolute data folder. */
export function dataDir() {
  const project = process.cwd();
  // The server opens this folder at run time. The build has no business tracing it.
  const dir = resolve(/*turbopackIgnore: true*/ project, envOf("DATA_DIR") ?? "desk-data");
  const inside = relative(project, dir);
  if (inside === "" || inside.startsWith("..") || isAbsolute(inside)) {
    throw new Error(`Inkfast keeps its data inside the project folder. INKFAST_DATA_DIR points somewhere else: ${dir}`);
  }
  return dir;
}

export const deskPath = () => join(dataDir(), "desk.db");
export const demoPath = () => join(dataDir(), "demo.db");
export const backupsDir = () => join(dataDir(), "backups");
