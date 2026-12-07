// Sharing verify links from Setup. It opens the same verify-only door as starting Inkfast with --share: verify
// pages and what they need to draw themselves get through, and nothing else. The desk stays on this computer.
//
// It's off until someone turns it on, and it doesn't come back on by itself: closing Inkfast closes the door,
// and the next start begins with it off. Runs only on the server.
import type { Server } from "node:http";
import { networkInterfaces } from "node:os";
import { openDoor } from "../../scripts/share-door.mjs";
import type { ShareState } from "@/lib/types";
import { envOf } from "@/lib/env.mjs";

export type { ShareState };

type Door = { server: Server; url: string; since: string };

// One door for the whole server, however many routes and pages ask about it.
const holder = globalThis as typeof globalThis & { __receiptsDoor?: Door | null };

/** This computer's address on its network, or null if it has none. */
export function lanAddress(): string | null {
  return (
    Object.values(networkInterfaces())
      .flat()
      .find((net) => net && net.family === "IPv4" && !net.internal)?.address ?? null
  );
}

export function shareState(): ShareState {
  const door = holder.__receiptsDoor;
  if (door) return { on: true, how: "setup", url: door.url, since: door.since };
  const started = envOf("SHARE_URL");
  if (started) return { on: true, how: "start", url: started };
  return { on: false };
}

/** Where a verify link printed on paper or a PDF points: the share door when sharing is on, otherwise where Inkfast runs. */
export const verifyBase = (): string => shareBase() ?? envOf("URL") ?? "http://localhost:3000";

/** The address a copied verify link should start with while sharing is on. */
export const shareBase = (): string | undefined => {
  const state = shareState();
  return state.on ? state.url : undefined;
};

/**
 * Opens or closes the door. The door stands one port above the desk, as it does with --share.
 * Throws a plain-word message if it can't.
 */
export async function setSharing(on: boolean, deskPort: number, now: string): Promise<ShareState> {
  const state = shareState();
  if (state.on && state.how === "start") {
    if (on) return state;
    throw new Error("Sharing was turned on when Inkfast started, with --share. To turn it off, close Inkfast and start it again without --share.");
  }
  if (!on) {
    const door = holder.__receiptsDoor;
    holder.__receiptsDoor = null;
    if (door) await new Promise<void>((resolve) => door.server.close(() => resolve()));
    return shareState();
  }
  if (state.on) return state;
  const address = lanAddress();
  if (!address) throw new Error("This computer isn't on a network right now, so there's nobody to share with. Nothing changed.");
  const port = deskPort + 1;
  let server: Server;
  try {
    server = (await openDoor({ port, deskPort })) as Server;
  } catch {
    throw new Error(`Port ${port} is already in use on this computer, so sharing couldn't start. Nothing changed.`);
  }
  // A door left open isn't kept alive by an idle visitor, and closes cleanly when Inkfast does.
  server.unref();
  holder.__receiptsDoor = { server, url: `http://${address}:${port}`, since: now };
  return shareState();
}
