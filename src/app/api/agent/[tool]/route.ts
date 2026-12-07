// The door the local MCP server uses. Only something on this computer that can read the desk's secret gets in:
// no browser, no web page, no other computer. A hosted version would put per-agent keys in front of these same
// four tools; nothing else about them would change.
import { addToAgentDraft, agentPolicy, agentStatus, countCall, fileAgentDraft, MAX_BYTES, readInbox, tokenMatches } from "@/engine/agents";
import { deskDb } from "@/engine/datasets";
import { Refused } from "@/engine/desk";
import { agentName } from "@/lib/agent-draft";
import { publicDemo } from "@/lib/network";

const LOCAL = new Set(["localhost", "127.0.0.1", "[::1]"]);
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

function refused(request: Request): string | null {
  if (publicDemo()) return "This is the public sample. Agents file drafts on a desk on their own computer.";
  const host = (request.headers.get("host") ?? "").toLowerCase();
  const name = host.startsWith("[") ? host.slice(0, host.indexOf("]") + 1) : host.split(":")[0];
  if (!LOCAL.has(name)) return "Agents can only reach this desk from this computer.";
  // A browser always says where a request came from. The MCP server never does, so anything that does is refused.
  // Node's own fetch sends sec-fetch-mode, so only the two a browser always sends are read.
  if (request.headers.get("origin") || request.headers.get("sec-fetch-site")) return "Agents don't reach this desk through a web browser.";
  if (!(request.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json")) return "Send this as JSON.";
  const bearer = (request.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!tokenMatches(bearer)) return "That isn't this desk's agent key. Connect through the Inkfast MCP server.";
  return null;
}

export async function POST(request: Request, { params }: { params: Promise<{ tool: string }> }) {
  const reason = refused(request);
  if (reason) return json({ error: reason }, 403);
  if (Number(request.headers.get("content-length") ?? 0) > MAX_BYTES) return json({ error: `That's bigger than ${MAX_BYTES / 1024} KB. Nothing was filed.` }, 413);
  const text = await request.text();
  if (Buffer.byteLength(text) > MAX_BYTES) return json({ error: `That's bigger than ${MAX_BYTES / 1024} KB. Nothing was filed.` }, 413);
  let body: Record<string, unknown>;
  try {
    body = JSON.parse(text || "{}");
  } catch {
    return json({ error: "That wasn't readable JSON." }, 400);
  }
  const name = agentName(request.headers.get("x-inkfast-agent") ?? request.headers.get("x-receipts-agent"));
  if (!name) return json({ error: "Say which agent this is." }, 422);
  const { tool } = await params;
  const db = deskDb();
  try {
    countCall(name);
    // Anything waiting in the drop folder goes in first, so status answers include it.
    readInbox(db);
    switch (tool) {
      case "file":
        return json({ filed: fileAgentDraft(db, name, "mcp", body.draft) });
      case "add":
        return json({ draft: addToAgentDraft(db, name, body.id, body.addition) });
      case "status":
        return json({ draft: agentStatus(db, name, body.id) });
      case "policy":
        return json(agentPolicy(db, name));
      default:
        return json({ error: "Agents can file a draft, add to one, check one, or read the policy. Nothing else." }, 404);
    }
  } catch (error) {
    if (error instanceof Refused) return json({ error: error.message }, error.status);
    console.error(error);
    return json({ error: "That didn't work. Nothing changed. Try again." }, 500);
  }
}
