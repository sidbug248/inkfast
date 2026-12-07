import { refuseReason } from "@/engine/guard";
import { nowOn } from "@/engine/desk";
import { logEvent } from "@/engine/records";
import { setSharing } from "@/engine/share";
import { deskContext } from "@/engine/view";

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

/** Turns sharing verify links on or off, from Setup. Only the desk itself, on this computer, can ask. */
export async function POST(request: Request) {
  const reason = refuseReason(request);
  if (reason) return json({ error: reason }, 403);
  let body: { on?: unknown };
  try {
    body = (await request.json()) as { on?: unknown };
  } catch {
    return json({ error: "That wasn't readable." }, 400);
  }
  if (typeof body?.on !== "boolean") return json({ error: "Say on or off." }, 400);
  // The door stands one port above the desk. The desk's own port is the one this request came in on.
  const deskPort = Number(new URL(`http://${request.headers.get("host")}`).port) || 80;
  const { db } = deskContext();
  const at = nowOn(db);
  try {
    const state = await setSharing(body.on, deskPort, at);
    logEvent(db, { at, type: body.on ? "sharing_on" : "sharing_off", detail: state.on ? { url: state.url } : {} });
    return json({ ok: true, sharing: state });
  } catch (error) {
    return json({ error: error instanceof Error ? error.message : "Sharing didn't change. Try again." }, 409);
  }
}
