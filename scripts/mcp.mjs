#!/usr/bin/env node
// The Inkfast MCP server, for AI agents on this computer (Claude desktop, Claude Code, Codex, or anything else
// that speaks MCP over stdio). It has four tools: file a draft receipt, add to a draft it filed, check a draft,
// and read the desk's policy. It can't sign, approve or withdraw anything, and neither can anything it sends.
//
// It speaks to the desk running on this computer, with the desk's own agent key from its data folder. When the
// desk isn't running, a new draft goes into the drop folder instead and lands the next time Inkfast opens.
// No dependencies: MCP over stdio is one JSON-RPC message per line.
//
//   node scripts/mcp.mjs                 (run from the Inkfast folder, or give the full path)
//   INKFAST_AGENT_NAME="My agent"       a name to file under, if the app doesn't introduce itself
//   INKFAST_PORT=3000                   where the desk runs, if not 3000
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { envOf } from "../src/lib/env.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const dataDir = (() => {
  const dir = resolve(root, envOf("DATA_DIR") ?? "desk-data");
  const inside = relative(root, dir);
  if (inside === "" || inside.startsWith("..") || isAbsolute(inside)) throw new Error("INKFAST_DATA_DIR must be inside the Inkfast folder.");
  return dir;
})();
const desk = `http://127.0.0.1:${Number(envOf("PORT")) || 3000}`;
const VERSION = "0.2.0";
const MAX_BYTES = 256 * 1024;
let agent = envOf("AGENT_NAME")?.trim() || "";

const draftSchema = JSON.parse(readFileSync(join(root, "spec", "agent-draft-v0.2.json"), "utf8"));
const { agent: _fileOnly, ...draftProperties } = draftSchema.properties;
const sourceItems = draftSchema.properties.sources;
const checkItems = draftSchema.properties.checks;

const TOOLS = [
  {
    name: "file_draft",
    title: "File a draft receipt",
    description:
      "File a draft receipt on the Inkfast desk for work you just did: what you were asked, the model you used, your sources, the checks you ran, the cost, and the risk you think applies. It waits for a named person. You can't sign or approve it; the desk's policy sets its risk tier. Call read_policy first to pick the kind of work. To file a test, or check the connection, use kind \"test\".",
    inputSchema: { type: "object", additionalProperties: false, required: draftSchema.required, properties: draftProperties },
  },
  {
    name: "add_to_draft",
    title: "Add to a draft you filed",
    description: "Add sources, checks, evidence for your checks, cost, a note, or lines of what you were given, inferred or changed, to a draft you filed, while nobody has signed it. Sources arrive unchecked; parts of the cost already known don't change.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["id"],
      properties: {
        id: { type: "string", maxLength: 40 },
        sources: sourceItems,
        checks: checkItems,
        evidence: {
          type: "array",
          maxItems: 10,
          description: "Evidence for checks you already reported on this draft, by the check's name. With evidence, a check reads as verified.",
          items: { type: "object", additionalProperties: false, required: ["check"], properties: { check: { type: "string", maxLength: 300 }, ...draftSchema.properties.checks.items.properties.evidence.properties } },
        },
        given: draftSchema.properties.given,
        inferred: draftSchema.properties.inferred,
        changed: draftSchema.properties.changed,
        cost: draftSchema.properties.cost,
        note: { type: "string", maxLength: 1000 },
      },
    },
  },
  {
    name: "check_draft",
    title: "Check a draft you filed",
    description: "How a draft you filed stands: waiting for a person's stamp, needing a fix, signed, or withdrawn, and by whom.",
    inputSchema: { type: "object", additionalProperties: false, required: ["id"], properties: { id: { type: "string", maxLength: 40 } } },
  },
  {
    name: "read_policy",
    title: "Read the desk's policy",
    description: "The kinds of work this desk knows, the risk tier its policy gives each, and what each tier needs before a person can sign.",
    inputSchema: { type: "object", additionalProperties: false, properties: {} },
  },
];

const send = (message) => process.stdout.write(`${JSON.stringify(message)}\n`);
const reply = (id, result) => send({ jsonrpc: "2.0", id, result });
const fail = (id, code, message) => send({ jsonrpc: "2.0", id, error: { code, message } });
const said = (text, isError = false, data) => ({ content: [{ type: "text", text }], ...(data ? { structuredContent: data } : {}), ...(isError ? { isError: true } : {}) });

const token = () => {
  try {
    return readFileSync(join(dataDir, "agent-token"), "utf8").trim();
  } catch {
    return "";
  }
};

/** Calls the desk. Returns null when it isn't running. */
async function ask(tool, body, again = true) {
  const payload = JSON.stringify(body);
  if (Buffer.byteLength(payload) > MAX_BYTES) return { status: 413, data: { error: `That's bigger than ${MAX_BYTES / 1024} KB. Nothing was sent.` } };
  const key = token();
  try {
    const response = await fetch(`${desk}/api/agent/${tool}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}`, "X-Inkfast-Agent": agent || "Unnamed agent" },
      body: payload,
      signal: AbortSignal.timeout(15000),
    });
    // A desk that has never been asked before makes its key on the first call. Read it, and ask once more.
    if (response.status === 403 && !key && again && token()) return ask(tool, body, false);
    return { status: response.status, data: await response.json().catch(() => ({ error: "The desk sent back something unreadable." })) };
  } catch {
    return null;
  }
}

/** With the desk closed, a new draft waits in the drop folder. It's checked, like any other, when it's read. */
function dropInInbox(draft) {
  const inbox = join(dataDir, "inbox");
  mkdirSync(inbox, { recursive: true });
  const name = `${new Date().toISOString().replace(/[:.]/g, "-")}-${randomBytes(3).toString("hex")}.json`;
  const body = JSON.stringify({ ...draft, agent: agent || "Unnamed agent" }, null, 2);
  if (Buffer.byteLength(body) > MAX_BYTES) throw new Error(`That's bigger than ${MAX_BYTES / 1024} KB. Nothing was filed.`);
  // Written beside the real name first, so the desk never reads half a file.
  writeFileSync(join(inbox, `${name}.part`), body);
  renameSync(join(inbox, `${name}.part`), join(inbox, name));
  return name;
}

const closed = "Inkfast isn't running on this computer, so this can't be answered now. Ask the person to start Inkfast.";

async function call(name, args = {}) {
  switch (name) {
    case "file_draft": {
      const result = await ask("file", { draft: args });
      if (!result) {
        if (!existsSync(dataDir)) return said("Inkfast hasn't been set up in this folder yet, so there's no desk to file to. Nothing was filed.", true);
        const file = dropInInbox(args);
        return said(`Inkfast isn't running, so the draft waits in its drop folder as ${file}. It goes onto the desk the next time Inkfast opens. If it's refused then, the reason is in desk-data/inbox/refused.`, false, { queued: file });
      }
      if (result.status !== 200) return said(result.data.error ?? "The desk refused that.", true);
      const filed = result.data.filed;
      return said(`Filed draft ${filed.id}: "${filed.title}". Risk tier set by policy: ${filed.risk ?? "not set yet"}. It waits for: ${filed.waits_for} A person sees it at ${desk}${filed.link}.`, false, filed);
    }
    case "add_to_draft": {
      const { id, ...addition } = args;
      const result = await ask("add", { id, addition });
      if (!result) return said(closed, true);
      if (result.status !== 200) return said(result.data.error ?? "The desk refused that.", true);
      return said(`Added to draft ${result.data.draft.id}. It waits for: ${result.data.draft.waits_for}`, false, result.data.draft);
    }
    case "check_draft": {
      const result = await ask("status", { id: args.id });
      if (!result) return said(closed, true);
      if (result.status !== 200) return said(result.data.error ?? "The desk refused that.", true);
      const d = result.data.draft;
      const who = d.signed_by ? ` Signed by ${d.signed_by} on ${d.signed_at}.` : d.withdrawn ? ` Withdrawn by ${d.withdrawn.by}: ${d.withdrawn.reason}` : "";
      return said(`Draft ${d.id}, "${d.title}": ${d.status}.${who} It waits for: ${d.waits_for}`, false, d);
    }
    case "read_policy": {
      const result = await ask("policy", {});
      if (!result) return said(closed, true);
      if (result.status !== 200) return said(result.data.error ?? "The desk refused that.", true);
      return said(JSON.stringify(result.data, null, 2), false, result.data);
    }
    default:
      return null;
  }
}

const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });
for await (const line of lines) {
  if (!line.trim()) continue;
  if (Buffer.byteLength(line) > MAX_BYTES * 2) {
    fail(null, -32600, "That message is too big.");
    continue;
  }
  let message;
  try {
    message = JSON.parse(line);
  } catch {
    fail(null, -32700, "That wasn't readable JSON.");
    continue;
  }
  const { id, method, params } = message ?? {};
  const isRequest = id !== undefined && id !== null;
  try {
    if (method === "initialize") {
      // Whatever the app calls itself becomes the name its drafts are filed under, unless one was set.
      if (!agent && typeof params?.clientInfo?.name === "string") agent = params.clientInfo.name;
      reply(id, {
        protocolVersion: typeof params?.protocolVersion === "string" ? params.protocolVersion : "2025-06-18",
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: "inkfast", title: "Inkfast", version: VERSION },
        instructions:
          "Inkfast keeps a receipt for each piece of AI work. When you finish work for someone, file a draft with file_draft: what you were asked, the model, your sources, the checks you ran and the cost. A named person signs it on the desk. You can't sign, approve or withdraw anything.",
      });
    } else if (method === "ping") {
      if (isRequest) reply(id, {});
    } else if (method === "tools/list") {
      reply(id, { tools: TOOLS });
    } else if (method === "tools/call") {
      const result = await call(params?.name, params?.arguments ?? {});
      if (!result) fail(id, -32602, `There's no tool called ${params?.name}. The tools are file_draft, add_to_draft, check_draft and read_policy.`);
      else reply(id, result);
    } else if (typeof method === "string" && method.startsWith("notifications/")) {
      // Nothing to answer.
    } else if (isRequest) {
      fail(id, -32601, `Inkfast doesn't do ${method}.`);
    }
  } catch (error) {
    if (isRequest) reply(id, said(error instanceof Error ? error.message : "That didn't work.", true));
  }
}
