#!/usr/bin/env node
// Runs one task on a local model served on this computer, and files the result as a draft receipt through the
// drop folder. For models whose app speaks the OpenAI-compatible API but not MCP: llama.cpp's llama-server,
// Ollama and LM Studio all do. The model only writes the work; a named person on the desk still signs.
//
//   node scripts/local-model-filer.mjs --endpoint http://127.0.0.1:8080 --agent "Local Qwen" --title "..." --ask "..."
//
// Options: --model (the model's name, if the server serves more than one), --kind, --risk low|medium|high.
// It calls only the endpoint given, and only if that endpoint is on this computer.
import { randomBytes } from "node:crypto";
import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { envOf } from "../src/lib/env.mjs";

const args = Object.fromEntries(
  process.argv
    .slice(2)
    .reduce((pairs, word, i, all) => (word.startsWith("--") ? [...pairs, [word.slice(2), all[i + 1]]] : pairs), [])
    .filter(([, value]) => value !== undefined && !String(value).startsWith("--")),
);
const stop = (message) => {
  console.error(message);
  process.exit(1);
};
for (const need of ["endpoint", "agent", "title", "ask"]) if (!args[need]) stop(`Say --${need}.`);

const endpoint = new URL(args.endpoint);
if (!["127.0.0.1", "localhost", "[::1]"].includes(endpoint.hostname)) stop("The model has to be served on this computer. Nothing was sent anywhere.");

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const dataDir = resolve(root, envOf("DATA_DIR") ?? "desk-data");
const inside = relative(root, dataDir);
if (inside === "" || inside.startsWith("..") || isAbsolute(inside)) stop("INKFAST_DATA_DIR must be inside the Inkfast folder.");

const started = Date.now();
const response = await fetch(new URL("/v1/chat/completions", endpoint), {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ ...(args.model ? { model: args.model } : {}), messages: [{ role: "user", content: args.ask }], max_tokens: 1024, temperature: 0.2 }),
  signal: AbortSignal.timeout(10 * 60 * 1000),
}).catch((error) => stop(`The model at ${endpoint.origin} didn't answer: ${error.message}. Nothing was filed.`));
if (!response.ok) stop(`The model at ${endpoint.origin} said ${response.status}. Nothing was filed.`);
const answer = await response.json();
const text = String(answer?.choices?.[0]?.message?.content ?? "").trim();
if (!text) stop("The model sent back no text. Nothing was filed.");
const tokens = Number(answer?.usage?.total_tokens);
const model = String(args.model ?? answer?.model ?? "local model").slice(0, 120);

const draft = {
  agent: args.agent,
  title: args.title,
  asked: args.ask,
  model,
  used_for: `Ran on this computer at ${endpoint.origin}, in ${Math.round((Date.now() - started) / 1000)} seconds. Nothing left the computer.`,
  work_text: text.slice(0, 200000),
  ...(args.kind ? { kind: args.kind } : {}),
  ...(Number.isInteger(tokens) && tokens >= 0 ? { cost: { total_usd: 0, tokens } } : { cost: { total_usd: 0 } }),
  ...(["low", "medium", "high"].includes(args.risk) ? { suggested_risk: args.risk } : {}),
};

const inbox = join(dataDir, "inbox");
mkdirSync(inbox, { recursive: true });
const name = `${new Date().toISOString().replace(/[:.]/g, "-")}-${randomBytes(3).toString("hex")}.json`;
// Written under another name first, so the desk never reads half a file.
writeFileSync(join(inbox, `${name}.part`), JSON.stringify(draft, null, 2));
renameSync(join(inbox, `${name}.part`), join(inbox, name));
console.log(`Filed into the drop folder as ${name}. It goes onto the desk the next time a desk page opens.`);
