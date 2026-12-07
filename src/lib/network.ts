// Whether the whole desk is open on the network right now. Starting with --desk-on-network opens it for a short
// test, and it closes by itself when the time is up. Plain calculation, so the proxy, the routes and the screens agree.

import { envOf } from "./env.mjs";

/**
 * The public sample: Larkmoor only, read-only, for putting on the web. Set INKFAST_PUBLIC_DEMO=1 where it's hosted.
 * It never opens a real desk, answers to any web address, and refuses every change.
 */
export const publicDemo = (env: Record<string, string | undefined> = process.env) => envOf("PUBLIC_DEMO", env) === "1";

export const PUBLIC_DEMO_REFUSAL = "This is the public sample, so nothing on it can be changed. To try signing, run Inkfast on your own computer.";

export type NetworkWindow = { on: false } | { on: true; until: string };

export function deskOnNetwork(env: Record<string, string | undefined> = process.env, now = Date.now()): NetworkWindow {
  if (envOf("DESK_ON_NETWORK", env) !== "1") return { on: false };
  const until = envOf("DESK_ON_NETWORK_UNTIL", env);
  // There is always an end time. Without one, or with one that can't be read, the desk stays on this computer only.
  // Once the time is up, it answers on this computer only, as if it had been started the usual way.
  if (!until || !(now < Date.parse(until))) return { on: false };
  return { on: true, until };
}
