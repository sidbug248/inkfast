import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { checkProof } from "../scripts/proof-checker.mjs";
import { ownServer, type OwnServer } from "./support/own-server";

// AI agents filing their own draft receipts: through the MCP server, and through the drop folder. An agent files
// and adds to a draft. A named person signs. Nothing an agent sends can sign, set a tier, or reach signed work.
const PORT = 3132;
let server: OwnServer;
let url = "";

test.beforeEach(async () => {
  server = await ownServer(PORT, "agents");
  url = server.url;
  await post("/api/desk/setup", { company: { name: "Fernhill Bakery", time_zone: "America/New_York" } });
  await post("/api/desk/setup", { person: { name: "Ada Brennan", role: "Owner", can_sign: true } });
  await post("/api/desk/setup", { person: { name: "Ravi Menon", role: "Bookkeeper", can_sign: false } });
});
test.afterEach(async () => {
  await server.stop();
});

const post = (path: string, data: unknown) => fetch(`${url}${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) });
const go = (page: Page, path: string) => page.goto(`${url}${path}`, { waitUntil: "networkidle" });

/** The MCP server, run the way Claude desktop runs it: a child process speaking JSON-RPC, one line each way. */
function mcp(env: Record<string, string> = {}) {
  const child: ChildProcessWithoutNullStreams = spawn(process.execPath, [join("scripts", "mcp.mjs")], { env: { ...process.env, INKFAST_DATA_DIR: server.folder, INKFAST_PORT: String(PORT), ...env } });
  let buffer = "";
  const waiting = new Map<number, (value: any) => void>();
  child.stdout.on("data", (chunk) => {
    buffer += String(chunk);
    let end: number;
    while ((end = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, end);
      buffer = buffer.slice(end + 1);
      const message = JSON.parse(line);
      waiting.get(message.id)?.(message);
    }
  });
  let next = 0;
  const request = (method: string, params?: unknown) =>
    new Promise<any>((resolve) => {
      next += 1;
      waiting.set(next, resolve);
      child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: next, method, ...(params === undefined ? {} : { params }) })}\n`);
    });
  const callTool = async (name: string, args: unknown) => (await request("tools/call", { name, arguments: args })).result;
  return { request, callTool, stop: () => child.kill() };
}

const DRAFT = {
  title: "Supplier email summary",
  asked: "Summarize this week's supplier emails for the buyer. Margin notes are confidential.",
  model: "claude-opus-5-5",
  sources: [{ title: "Supplier inbox, Nov 16 to 20" }],
  checks: [{ name: "Every supplier named in the inbox appears", result: "passed" }],
  cost: { total_usd: 0.42, tokens: 4200 },
  suggested_risk: "low",
  suggested_reason: "It stays inside the team.",
};

test("an agent connects over MCP, files a draft that waits for a person, checks it, and can't sign it", async ({ page }) => {
  const agent = mcp();
  const hello = await agent.request("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "claude-code", version: "1" } });
  expect(hello.result.serverInfo.name).toBe("inkfast");
  expect(hello.result.capabilities.tools).toBeTruthy();
  const tools = (await agent.request("tools/list")).result.tools;
  expect(tools.map((tool: { name: string }) => tool.name)).toEqual(["file_draft", "add_to_draft", "check_draft", "read_policy"]);
  // Nothing in what it can send names a tier, a signature or a stamp.
  const schema = JSON.stringify(tools[0].inputSchema);
  for (const word of ["risk_tier", "approved_by", "stamp", "status", "checked_by"]) expect(schema).not.toContain(`"${word}"`);

  const policy = await agent.callTool("read_policy", {});
  expect(policy.structuredContent.policy).toBe("Standard");
  const filed = await agent.callTool("file_draft", { ...DRAFT, kind: "internal_briefing" });
  expect(filed.isError).toBeUndefined();
  const id = filed.structuredContent.id as string;
  expect(filed.content[0].text).toContain(`Filed draft ${id}: "Supplier email summary". Risk tier set by policy: low.`);

  await go(page, `/receipts/${id}`);
  await expect(page.getByTestId("filed-by")).toHaveText("Filed as a draft by Claude Code, an AI agent, through MCP. It said low risk (It stays inside the team). Policy says the same. The name Claude Code is reported by the agent itself.");
  await expect(page.getByTestId("asked")).toContainText("Summarize this week's supplier emails for the buyer.");
  await expect(page.locator('[data-field="made_with"]')).toContainText("claude-opus-5-5");
  // Sources arrive unchecked, and checks say who ran them.
  await expect(page.locator('[data-field="sources"]')).toContainText("Supplier inbox, Nov 16 to 20");
  await expect(page.locator('[data-field="checks"]')).toContainText("Claimed by Claude Code, an AI agent. No evidence is attached, so it's the agent's word.");
  // What it was asked never reaches a verify link, even in the proof a checker downloads.
  const verify = await (await fetch(`${url}/verify/${id}`)).text();
  expect(verify).not.toContain("Margin notes are confidential");
  expect(JSON.stringify(await (await fetch(`${url}/verify/${id}/proof.json`)).json())).not.toContain("Margin notes");

  const added = await agent.callTool("add_to_draft", { id, checks: [{ name: "Totals match the ledger", result: "passed" }], note: "Two suppliers didn't reply." });
  expect(added.isError).toBeUndefined();
  const status = await agent.callTool("check_draft", { id });
  expect(status.structuredContent.status).toBe("waiting");
  expect(status.structuredContent.waits_for).toBe("A named person's stamp. An agent can't sign.");
  // There is no tool that signs, and a made-up one is refused.
  const sneaky = await agent.request("tools/call", { name: "stamp", arguments: { id } });
  expect(sneaky.error.message).toContain("There's no tool called stamp.");

  // A person signs, and then the agent can't add to it.
  expect((await post(`/api/desk/receipts/${id}/stamp`, { approver: "Ada Brennan", next: { finished: true } })).status).toBe(200);
  const signed = await agent.callTool("check_draft", { id });
  expect(signed.content[0].text).toContain("stamped. Signed by Ada Brennan");
  // Signed, what it was asked is sealed but hidden: the outside checker still passes, and never sees the words.
  const proof = await (await fetch(`${url}/verify/${id}/proof.json`)).json();
  expect(checkProof(proof)).toEqual([]);
  expect(JSON.stringify(proof)).not.toContain("Margin notes");
  expect(proof.field_hashes["work.asked"]).toBeTruthy();
  await go(page, "/setup");
  await expect(page.getByTestId("agents-panel")).toContainText("Claude Code");
  await expect(page.getByTestId("agents-panel")).toContainText("One draft filed, through MCP.");
  await expect(page.getByTestId("agents-names-note")).toHaveText("Each name below is reported by the agent itself. Anything on this computer that can reach the MCP server or the drop folder can file under any name, so treat a name as the agent's word. A person still reviews every draft.");
  const late = await agent.callTool("add_to_draft", { id, note: "One more thing." });
  expect(late.isError).toBe(true);

  // Switched off in Setup, it's turned away, and what it filed stays.
  await page.getByRole("switch", { name: /Claude Code/ }).click();
  await expect(page.getByTestId("agents-status")).toHaveText("Claude Code is off. This desk won't take new drafts from it. What it filed stays as it is.");
  const refused = await agent.callTool("file_draft", DRAFT);
  expect(refused.isError).toBe(true);
  expect(refused.content[0].text).toBe("Claude Code is switched off in Setup, so this desk isn't taking anything from it.");
  await go(page, "/history");
  await expect(page.locator(".history-roll")).toContainText("Claude Code filed “Supplier email summary” as a draft, through MCP. It waits for a person on the desk.");
  await expect(page.locator(".history-roll")).toContainText("Claude Code was switched off in Setup.");
  agent.stop();
  expect(server.outsideCalls()).toBe("");
});

test("an agent that says higher risk than policy raises the tier, and the receipt says who raised it", async ({ page }) => {
  const agent = mcp();
  await agent.request("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "claude-code", version: "1" } });
  const higher = await agent.callTool("file_draft", { ...DRAFT, title: "Supplier risk note", kind: "internal_briefing", suggested_risk: "high", suggested_reason: "It names a supplier in trouble" });
  expect(higher.content[0].text).toContain("Risk tier set by policy: high.");
  await go(page, `/receipts/${higher.structuredContent.id}`);
  await expect(page.getByTestId("filed-by")).toHaveText("Filed as a draft by Claude Code, an AI agent, through MCP. It said high risk (It names a supplier in trouble). That raised the tier to high. An agent can raise a tier, never lower it. The name Claude Code is reported by the agent itself.");
  await expect(page.locator('[data-field="risk_tier"]')).toContainText("Claude Code, the AI agent that filed it, said it's high risk, so it's treated as high.");
  // Saying lower changes nothing.
  const lower = await agent.callTool("file_draft", { ...DRAFT, title: "Price note", kind: "pricing_change", suggested_risk: "low" });
  expect(lower.content[0].text).toContain("Risk tier set by policy: high.");
  await go(page, `/receipts/${lower.structuredContent.id}`);
  await expect(page.getByTestId("filed-by")).toContainText("It said low risk (It stays inside the team). Policy says high, and an agent can raise a tier, never lower it.");
  agent.stop();
});

test("an agent's checks are claims until evidence backs them, and its draft keeps what it was given, inferred and changed apart", async ({ page }) => {
  const agent = mcp();
  await agent.request("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "claude-code", version: "1" } });
  const filed = await agent.callTool("file_draft", {
    ...DRAFT,
    kind: "internal_briefing",
    checks: [
      { name: "Totals match the till", result: "passed", evidence: { name: "till-check.txt", text: "till total 1240 kg = sheet total 1240 kg" } },
      { name: "Every supplier appears", result: "passed" },
    ],
    given: ["The supplier inbox for Nov 16 to 20", "Last month's summary, as a pattern"],
    inferred: ["Two emails from the same supplier are one order"],
    changed: ["Nothing: it only read and wrote this summary"],
  });
  expect(filed.isError).toBeUndefined();
  const id = filed.structuredContent.id as string;
  await go(page, `/receipts/${id}`);
  const standing = page.getByTestId("check-standing");
  await expect(standing.nth(0)).toHaveText("Verified: Claude Code, an AI agent, ran it, and evidence is attached. A person still decides whether it's enough.");
  await expect(standing.nth(1)).toHaveText("Claimed by Claude Code, an AI agent. No evidence is attached, so it's the agent's word.");
  await expect(page.getByTestId("check-evidence").first()).toContainText("Evidence: till-check.txt, fingerprint");
  const account = page.getByTestId("agent-account");
  await expect(account).toContainText("What it was givenThe supplier inbox for Nov 16 to 20Last month's summary, as a pattern");
  await expect(account).toContainText("What it inferred, without being toldTwo emails from the same supplier are one order");
  await expect(account).toContainText("What it changedNothing: it only read and wrote this summary");

  // The agent backs its second check later, by name. It can't back a check it didn't run.
  const backed = await agent.callTool("add_to_draft", { id, evidence: [{ check: "Every supplier appears", url: "https://example.com/supplier-list" }], changed: ["Saved the summary to the shared drive"] });
  expect(backed.isError).toBeUndefined();
  const wrong = await agent.callTool("add_to_draft", { id, evidence: [{ check: "Made-up check", text: "x" }] });
  expect(wrong.isError).toBe(true);
  await go(page, `/receipts/${id}`);
  await expect(page.getByTestId("check-standing").nth(1)).toHaveText("Verified: Claude Code, an AI agent, ran it, and evidence is attached. A person still decides whether it's enough.");
  await expect(page.getByTestId("agent-account")).toContainText("Saved the summary to the shared drive");

  // A person can attach evidence too, on open work, and nobody can type evidence into a check by hand.
  const another = await agent.callTool("file_draft", { ...DRAFT, title: "Second note", kind: "internal_briefing", checks: [{ name: "Spelling", result: "passed" }] });
  const second = another.structuredContent.id as string;
  await go(page, `/receipts/${second}`);
  await expect(page.getByTestId("check-standing")).toHaveText("Claimed by Claude Code, an AI agent. No evidence is attached, so it's the agent's word.");
  await page.getByRole("button", { name: "Attach evidence" }).first().click();
  await page.locator(".evidence-attach input[type=file]").first().setInputFiles({ name: "spellcheck.txt", mimeType: "text/plain", buffer: Buffer.from("0 errors") });
  await expect(page.getByTestId("check-standing")).toHaveText("Verified: Claude Code, an AI agent, ran it, and evidence is attached. A person still decides whether it's enough.");
  await expect(page.getByTestId("check-evidence")).toContainText("Attached by Ada Brennan");
  // It's private unless the person attaching it says otherwise. Only they can make it public, and an agent's evidence stays private.
  await expect(page.getByTestId("check-evidence")).toContainText("Private: the verify link only says it's attached.");
  expect((await post(`/api/desk/receipts/${second}/evidence/privacy`, { check: 0, piece: 0, private: false, by: "Ravi Menon" })).status).toBe(403);
  const agents = await post(`/api/desk/receipts/${id}/evidence/privacy`, { check: 0, piece: 0, private: false, by: "Claude Code" });
  expect(agents.status).toBe(409);
  expect((await agents.json()).error).toBe("An AI agent attached this evidence, so it stays private.");
  await page.getByRole("button", { name: "Make it public" }).click();
  await expect(page.getByTestId("check-evidence")).toContainText("Anyone with the verify link can see its name.");
  await page.getByRole("button", { name: "Make it private" }).click();
  await expect(page.getByTestId("check-evidence")).toContainText("Private: the verify link only says it's attached.");
  // The agent's own evidence never reaches a verify link: not its name, not its link.
  const verifyFirst = await (await fetch(`${url}/verify/${id}`)).text();
  expect(verifyFirst).not.toContain("till-check.txt");
  expect(verifyFirst).not.toContain("example.com/supplier-list");
  const typed = await post("/api/desk/receipts", { title: "Typed", kind: "internal_briefing", made_with: [{ tool: "Claude" }], sources: [], checks: [{ name: "x", result: "passed", by: "Ada Brennan", claimed: true, evidence: [{ name: "x", by: "Ada Brennan", at: "2026-11-18T00:00:00Z" }] }], cost: { total_usd: 1 } });
  expect(typed.status).toBe(422);

  // On the verify link, the account stays private, and an unbacked claim is named as one.
  const verify = await (await fetch(`${url}/verify/${id}`)).text();
  expect(verify).not.toContain("Two emails from the same supplier");
  expect(JSON.stringify(await (await fetch(`${url}/verify/${id}/proof.json`)).json())).not.toContain("Two emails");
  // Signed, the outside checker still passes with the account sealed but hidden.
  expect((await post(`/api/desk/receipts/${id}/stamp`, { approver: "Ada Brennan", next: { finished: true } })).status).toBe(200);
  const proof = await (await fetch(`${url}/verify/${id}/proof.json`)).json();
  expect(checkProof(proof)).toEqual([]);
  expect(proof.field_hashes["work.account"]).toBeTruthy();
  await go(page, `/verify/${second}`);
  agent.stop();
});

test("a draft that would need a fix names a person to own it, and only a person can sign", async () => {
  const agent = mcp({ INKFAST_AGENT_NAME: "Codex" });
  await agent.request("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "something-else", version: "1" } });
  const filed = await agent.callTool("file_draft", { ...DRAFT, kind: "client_deliverable", asked_by: "Ravi Menon", checks: [{ name: "Prices match", result: "failed" }] });
  const id = filed.structuredContent.id as string;
  expect(filed.structuredContent.status).toBe("needs_fix");
  // The agent's name can't sign: it isn't a person on the desk.
  const stamp = await post(`/api/desk/receipts/${id}/stamp`, { approver: "Codex", next: { finished: true } });
  expect(stamp.status).toBe(422);
  agent.stop();
});

test("the desk's agent door turns away browsers, wrong keys, made-up fields and anything too big", async () => {
  const agent = mcp();
  await agent.request("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "claude-ai", version: "1" } });
  await agent.callTool("read_policy", {});
  agent.stop();
  const key = readFileSync(join(server.folder, "agent-token"), "utf8").trim();
  const door = (body: unknown, headers: Record<string, string> = {}) =>
    fetch(`${url}/api/agent/file`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}`, "X-Inkfast-Agent": "claude-ai", ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) });
  expect((await door({ draft: DRAFT }, { Origin: "https://evil.example" })).status).toBe(403);
  expect((await door({ draft: DRAFT }, { Authorization: "Bearer not-the-key" })).status).toBe(403);
  for (const sneak of [{ risk_tier: "low" }, { approved_by: "Ada Brennan" }, { stamp: { mark: "AB" } }, { status: "stamped" }]) {
    const reply = await door({ draft: { ...DRAFT, ...sneak } });
    expect(reply.status).toBe(422);
    expect(((await reply.json()) as { error: string }).error).toContain("isn't part of a draft");
  }
  const checked = await door({ draft: { ...DRAFT, sources: [{ title: "x", checked: true }] } });
  expect(checked.status).toBe(422);
  const decision = await door({ draft: { ...DRAFT, kind: "go_no_go" } });
  expect(decision.status).toBe(422);
  expect((await door("x".repeat(300 * 1024))).status).toBe(413);
  // The desk's own routes don't take the agent's word for anything either: filed_by can't be set by hand.
  const forged = await post("/api/desk/receipts", { title: "Forged", kind: "internal_briefing", filed_by: { agent: "Claude Code", via: "mcp", at: "2026-11-17T00:00:00Z" } });
  expect(forged.status).toBe(422);
});

test("the drop folder files a draft from any tool that can write a file, and says why it refused one", async ({ page }) => {
  const inbox = join(server.folder, "inbox");
  mkdirSync(inbox, { recursive: true });
  writeFileSync(join(inbox, "qwen-1.json"), JSON.stringify({ ...DRAFT, agent: "Local Qwen", model: "qwen3.5-9b" }));
  writeFileSync(join(inbox, "bad-1.json"), JSON.stringify({ ...DRAFT, agent: "Local Qwen", risk_tier: "low" }));
  writeFileSync(join(inbox, "not-json.json"), "{ this isn't json");
  await go(page, "/");
  expect(readdirSync(inbox).filter((file) => file.endsWith(".json"))).toEqual([]);
  expect(readdirSync(join(inbox, "filed")).filter((file) => file.endsWith("qwen-1.json"))).toHaveLength(1);
  const refused = readdirSync(join(inbox, "refused"));
  const why = refused.find((file) => file.endsWith("bad-1.json.why.txt"))!;
  expect(readFileSync(join(inbox, "refused", why), "utf8")).toContain("risk_tier isn't part of a draft");
  expect(refused.some((file) => file.endsWith("not-json.json.why.txt"))).toBe(true);
  await go(page, "/history");
  await expect(page.locator(".history-roll")).toContainText("Local Qwen filed “Supplier email summary” as a draft, through the drop folder.");
  await go(page, "/setup");
  await expect(page.getByTestId("agents-panel")).toContainText("One draft filed, through the drop folder.");
});

test("with the desk closed, the MCP server leaves the draft in the drop folder, and it lands when the desk opens", async ({ page }) => {
  const agent = mcp({ INKFAST_PORT: "3199" });
  await agent.request("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "claude-ai", version: "1" } });
  const queued = await agent.callTool("file_draft", DRAFT);
  expect(queued.content[0].text).toContain("Inkfast isn't running, so the draft waits in its drop folder");
  agent.stop();
  await go(page, "/");
  await go(page, "/history");
  await expect(page.locator(".history-roll")).toContainText("Claude desktop filed “Supplier email summary” as a draft, through the drop folder.");
});

test("a local model served on this computer files through the drop folder, with nothing sent anywhere else", async ({ page }) => {
  // A stand-in for llama.cpp's llama-server, Ollama or LM Studio: the same OpenAI-compatible answer, on this computer.
  const model = createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => (body += chunk));
    request.on("end", () => {
      const asked = JSON.parse(body);
      response.setHeader("Content-Type", "application/json");
      response.end(JSON.stringify({ model: "qwen3.5-9b-q4", choices: [{ message: { role: "assistant", content: `Three suppliers raised prices. (asked: ${asked.messages[0].content.slice(0, 20)})` } }], usage: { total_tokens: 812 } }));
    });
  });
  await new Promise<void>((resolve) => model.listen(0, "127.0.0.1", () => resolve()));
  const port = (model.address() as { port: number }).port;
  const run = spawn(process.execPath, [join("scripts", "local-model-filer.mjs"), "--endpoint", `http://127.0.0.1:${port}`, "--agent", "Local Qwen", "--title", "Supplier price notes", "--ask", "Which suppliers raised prices this week?", "--risk", "low"], { env: { ...process.env, INKFAST_DATA_DIR: server.folder } });
  let said = "";
  run.stdout.on("data", (chunk) => (said += chunk));
  await new Promise((resolve) => run.on("exit", resolve));
  model.close();
  expect(said).toContain("Filed into the drop folder");
  await go(page, "/");
  await go(page, "/history");
  await page.locator(".history-roll").getByRole("link", { name: /Supplier price notes/ }).click();
  await expect(page.getByTestId("filed-by")).toContainText("Filed as a draft by Local Qwen, an AI agent, through the drop folder.");
  await expect(page.locator('[data-field="made_with"]')).toContainText("qwen3.5-9b-q4");
  await expect(page.locator('[data-field="cost"]')).toContainText("812");
  // A model somewhere else is refused before anything is sent.
  const away = spawn(process.execPath, [join("scripts", "local-model-filer.mjs"), "--endpoint", "https://api.example.com", "--agent", "x", "--title", "x", "--ask", "x"], { env: { ...process.env, INKFAST_DATA_DIR: server.folder } });
  let err = "";
  away.stderr.on("data", (chunk) => (err += chunk));
  expect(await new Promise((resolve) => away.on("exit", resolve))).toBe(1);
  expect(err).toContain("The model has to be served on this computer.");
});

for (const colorScheme of ["light", "dark"] as const) {
  test(`Setup's agent list passes axe and fits a 320px screen, ${colorScheme}`, async ({ browser }) => {
    const agent = mcp();
    await agent.request("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "claude-code", version: "1" } });
    await agent.callTool("file_draft", DRAFT);
    agent.stop();
    const context = await browser.newContext({ colorScheme, viewport: { width: 320, height: 800 } });
    const page = await context.newPage();
    await go(page, "/setup");
    await page.locator("#agents-title").scrollIntoViewIfNeeded();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
    expect(results.violations.map((v) => v.id)).toEqual([]);
    await context.close();
  });
}

test("the agent key lives in the desk's data folder, which git ignores", () => {
  const ignore = readFileSync(".gitignore", "utf8");
  expect(ignore).toMatch(/^desk-data\/$/m);
});

test("Cost per outcome counts what each AI agent filed, by the name it reported", async ({ page }) => {
  const agent = mcp();
  await agent.request("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "claude-code", version: "1" } });
  const filed = await agent.callTool("file_draft", { ...DRAFT, kind: "internal_briefing" });
  expect(filed.isError).toBeUndefined();
  agent.stop();
  await go(page, "/costs");
  const tally = page.locator('[data-note="agents"]');
  await expect(tally.locator('[data-agent="Claude Code"]')).toHaveText("Claude Code: 1 filed, 0 signed, 1 still open, 0 withdrawn.$0.42");
  await expect(tally).toContainText("Each name is what the agent reported about itself. A missing cost is never counted as $0.");
  const scan = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]).analyze();
  expect(scan.violations.map((v) => v.id)).toEqual([]);
});

test("an agent can say which receipt its work continues and who it goes to next, and the receipt shows both", async ({ page }) => {
  const agent = mcp();
  await agent.request("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "claude-code", version: "1" } });
  const first = await agent.callTool("file_draft", { ...DRAFT, kind: "internal_briefing" });
  const parent = first.structuredContent.id as string;
  const second = await agent.callTool("file_draft", { ...DRAFT, title: "Buyer follow-up", kind: "internal_briefing", parent_receipt: parent, handed_to: "Ravi Menon" });
  expect(second.isError).toBeUndefined();
  const missing = await agent.callTool("file_draft", { ...DRAFT, title: "Orphan", kind: "internal_briefing", parent_receipt: "r-nothere" });
  expect(missing.isError).toBe(true);
  expect(missing.content[0].text).toContain("There's no receipt r-nothere on this desk to continue.");
  agent.stop();

  await go(page, `/receipts/${second.structuredContent.id}`);
  await expect(page.getByTestId("continues")).toHaveText("Continues an earlier receipt.");
  await expect(page.getByTestId("continues").getByRole("link")).toHaveAttribute("href", `/receipts/${parent}`);
  await expect(page.getByTestId("handed-to")).toHaveText("Handed to Ravi Menon next, as Claude Code reported it.");
  const scan = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]).analyze();
  expect(scan.violations.map((v) => v.id)).toEqual([]);
});

test("an agent can say its model's provider and where it ran, and a made-up place is refused", async ({ page }) => {
  const agent = mcp();
  await agent.request("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "claude-code", version: "1" } });
  const tools = await agent.request("tools/list");
  const fileDraft = tools.result.tools.find((tool: { name: string }) => tool.name === "file_draft");
  expect(fileDraft.inputSchema.properties.ran_in.enum).toEqual(["provider_cloud", "this_computer", "unknown"]);
  const filed = await agent.callTool("file_draft", { ...DRAFT, kind: "internal_briefing", model: "qwen3:8b", provider: "Ollama", ran_in: "this_computer" });
  expect(filed.isError).toBeUndefined();
  const wrong = await agent.callTool("file_draft", { ...DRAFT, kind: "internal_briefing", ran_in: "the moon" });
  expect(wrong.isError).toBe(true);
  expect(wrong.content[0].text).toContain("ran_in must be provider_cloud, this_computer or unknown.");
  agent.stop();
  await go(page, `/receipts/${filed.structuredContent.id}`);
  await expect(page.getByTestId("model-origin")).toHaveText("From Ollama. Ran on a computer at Fernhill Bakery, not in a provider's cloud.");
});
