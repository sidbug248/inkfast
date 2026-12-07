// Fixed salts for Larkmoor only, so its seals look the same after every reset and in every screenshot.
// A real receipt never uses this: the engine's stamp always draws fresh random salts, and a test proves it.
// Larkmoor is made up, so there is nothing for a predictable salt to give away.
import { createHash } from "node:crypto";

/** @param {string} id @param {string} path */
export const demoSalt = (id, path) => createHash("sha256").update(`larkmoor-demo-salt\n${id}\n${path}`).digest("hex").slice(0, 32);
