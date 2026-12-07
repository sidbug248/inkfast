// The door to everything that changes data. There are no logins yet, so this stops the other way in: a web
// page in the same browser quietly sending a request to the desk running on this computer.
import { deskOnNetwork, publicDemo, PUBLIC_DEMO_REFUSAL } from "@/lib/network";
import { Refused } from "./desk";

const LOCAL = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

const hostnameOf = (host: string) => (host.startsWith("[") ? host.slice(0, host.indexOf("]") + 1) : host.split(":")[0]);

/** Why this read isn't from the desk itself, or null if it is. For anything that hands over private contents. */
export function refuseRead(request: Request): string | null {
  const host = request.headers.get("host") ?? "";
  // A page can make a browser call any address, so a name that isn't local means someone is being clever.
  if (!LOCAL.has(hostnameOf(host).toLowerCase()) && !deskOnNetwork().on && !publicDemo()) return "This desk only answers on this computer.";
  const site = request.headers.get("sec-fetch-site");
  if (site && site !== "same-origin" && site !== "none") return "That request came from another website.";
  return null;
}

/** Why this request isn't from the desk itself, or null if it is. */
export function refuseReason(request: Request): string | null {
  // The public sample is for looking. Nothing anyone sends it changes it, so every visitor sees the same Larkmoor.
  if (publicDemo()) return PUBLIC_DEMO_REFUSAL;
  const host = request.headers.get("host") ?? "";
  const read = refuseRead(request);
  if (read) return read;

  const origin = request.headers.get("origin");
  if (origin) {
    let originHost = "";
    try {
      originHost = new URL(origin).host;
    } catch {
      return "That request came from somewhere unknown.";
    }
    if (originHost !== host) return "That request came from another website.";
  }

  // A form on another site can't send this type without the browser asking first, and nobody here says yes.
  if (!(request.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json")) return "Send this as JSON.";
  return null;
}

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

/** Wraps a route that changes something: the door check, then plain-word errors for anything refused. */
export function deskRoute<Params>(handler: (body: Record<string, unknown>, params: Params) => unknown) {
  return async (request: Request, context: { params: Promise<Params> }) => {
    const reason = refuseReason(request);
    if (reason) return json({ error: reason }, 403);
    let body: Record<string, unknown>;
    try {
      body = (await request.json()) as Record<string, unknown>;
    } catch {
      return json({ error: "That wasn't readable." }, 400);
    }
    if (typeof body !== "object" || body === null || Array.isArray(body)) return json({ error: "That wasn't readable." }, 400);
    try {
      return json((await handler(body, await context.params)) ?? { ok: true });
    } catch (error) {
      if (error instanceof Refused) return json({ error: error.message, fields: error.fields }, error.status);
      console.error(error);
      return json({ error: "That didn't save. Nothing changed. Try again." }, 500);
    }
  };
}
