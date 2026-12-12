# Connecting an AI agent to Inkfast

An AI agent on your computer can file a **draft receipt** for work it did. Every draft waits for a named person on your desk. An agent can't sign, approve, withdraw or change signed work, and your policy sets the risk tier. An agent's stated risk can raise a tier, never lower it.

There are two ways in:

- **The MCP server**, for apps that speak MCP: Claude desktop, Claude Code and Codex.
- **The drop folder**, for anything that can only write files.

Both use the same draft format, written down in `spec/agent-draft-v0.2.json`. Every agent shows up in **Setup, under AI agents that file drafts**, with a switch to turn it off.

## The four tools

| Tool | What it does |
| --- | --- |
| `file_draft` | Files a draft: what the agent was asked, the model it used, its sources, the checks it ran, the cost, and the risk it thinks applies |
| `add_to_draft` | Adds sources, checks, cost or a note to a draft it filed, while nobody has signed it |
| `check_draft` | Says how a draft it filed stands: waiting, needs a fix, signed or withdrawn |
| `read_policy` | Lists the kinds of work and what each risk tier needs |

## Handing work on

A draft can say where its work came from and where it goes next:

- `parent_receipt`: the id of a receipt on this desk that this work continues, like `r-1032`. A draft naming one the desk doesn't have is refused, and nothing is filed.
- `handed_to`: who, or which agent, the work goes to next.

Both are sealed with the work when a person signs, and both show on the receipt as what the agent reported. Neither one sets or changes a risk tier, and neither is a next step: a person still writes that when they sign. Drafts that leave them out work as before.

## Where the model came from

A draft can say its model's origin:

- `provider`: who provides the model, like `Anthropic`, `OpenAI` or `Ollama`.
- `ran_in`: where the model ran. One of `provider_cloud` (the provider's cloud), `this_computer` (the computer the agent runs on, inside the company) or `unknown`.

Both are optional. They're listed under "Made with" on the receipt, on its verify page and on a stamped PDF, and they're sealed with the work when a person signs. A receipt whose tools say their origin is written as format v0.5 (`spec/receipt-v0.5.json`). Receipts without one are written exactly as before, and every receipt already on a desk still checks unchanged. Like everything an agent sends, the origin can't set or lower a risk tier.

## When a next step is done

An agent can't mark a signed receipt's next step done. If its work finished that step, it says so in its draft, for example with `parent_receipt` naming the signed receipt and a summary saying what was done. A person at the desk then marks the step done on that receipt. The mark is dated, names who made it, and is chained onto the seal, so what was signed doesn't change.

## Filing a test

To check that an agent is connected, ask it to file a test. It sends kind `"test"`. A test receipt is low risk, labelled **Test** everywhere, left out of History counts and exports unless someone asks to see it, and never stamped onto a PDF, an email or a badge. Its verify page says it's a test.

## Claude desktop

1. Open Claude desktop's settings, then **Developer**, then **Edit Config**. This opens `claude_desktop_config.json`.
2. Add Inkfast under `mcpServers`, with the full path to your Inkfast folder:

```json
{
  "mcpServers": {
    "inkfast": {
      "command": "node",
      "args": ["C:\\path\\to\\inkfast\\scripts\\mcp.mjs"]
    }
  }
}
```

3. Restart Claude desktop. Ask it to "file a receipt for this work" when it finishes something. Drafts show up as **Claude desktop**.

## Claude Code

In a terminal, run this once:

```bash
claude mcp add inkfast --scope user -- node C:\path\to\inkfast\scripts\mcp.mjs
```

Drafts show up as **Claude Code**.

## Codex

Add this to `~/.codex/config.toml`:

```toml
[mcp_servers.inkfast]
command = "node"
args = ["C:\\path\\to\\inkfast\\scripts\\mcp.mjs"]
```

Set one up before the rename, under the name `receipts`? It keeps working. The name is yours to choose in each app's settings, and only the path to `mcp.mjs` matters.

## The drop folder

Save a `.json` file in `desk-data/inbox` inside your Inkfast folder. It must say who is filing it, in `agent`:

```json
{
  "agent": "Local Qwen",
  "title": "Supplier email summary",
  "asked": "Summarize this week's supplier emails for the buyer.",
  "model": "qwen3:8b",
  "provider": "Ollama",
  "ran_in": "this_computer",
  "sources": [{ "title": "Supplier inbox, Nov 16 to 20" }],
  "checks": [{ "name": "Every supplier named in the inbox appears", "result": "passed" }],
  "cost": { "tokens": 4200 },
  "suggested_risk": "low"
}
```

A check's `result` is `passed`, `failed`, `not_run` or `not_applicable`. A check reported as passed shows as Unknown until evidence is attached to it: an agent's word alone is never a pass.

Inkfast reads the folder whenever a page of the desk opens. Each file moves to `inbox/filed`, or to `inbox/refused` with a `.why.txt` beside it saying what was wrong.

Write the file under another name first and rename it when it's done, so Inkfast never reads half a file.

## If Inkfast isn't running

The MCP server puts a new draft in the drop folder, and it lands the next time Inkfast opens. Checking a draft and reading the policy need Inkfast to be running.

## The limits

- 30 drafts an hour and 300 calls an hour from each agent.
- Each request or file can be at most 256 KB.
- At most 30 sources and 30 checks per draft.
- A title can be at most 120 characters, and what was asked at most 2,000.
- Anything bigger or unknown is refused, with every reason named. Nothing is cut short.

## What the agent's words become

- **What it was asked** is sealed with the work when a person signs. It is never shown on a verify link.
- **The model** is listed under "Made with", with its provider and where it ran when the agent says them.
- **Sources** arrive unchecked. A person checks them. A `path` to a file on another computer, like `\\server\share\a.xlsx` or `file://server/a.xlsx`, is refused with a reason, because opening it would send this computer's Windows sign-in to that computer. Copy the file to this computer and name that path instead.
- **Checks** are recorded as run by the agent, by name, and read as the agent's **claim** until evidence is attached. Send it with the check (`"evidence": { "name": "test-log.txt", "text": "..." }` or `{ "url": "..." }`), add it later with `add_to_draft` (`"evidence": [{ "check": "<the check's name>", "text": "..." }]`), or a person attaches a file on the receipt. With evidence, the check reads as **verified**: there's something to look at. A person still decides whether it's enough, and still signs. Evidence an agent sends is private: a verify link says only that it's attached. An agent can't make it public.
- **What it was given, inferred and changed** are three separate lists (`given`, `inferred`, `changed`), up to 30 lines each. The receipt shows them apart, so nobody mistakes a guess for an input or misses a change. They're sealed with the work and never shown on a verify link.
- **The suggested risk** can raise the tier, never lower it. Policy's tier for the kind of work is the floor. If the agent says higher, the tier rises to it, and the receipt names the agent that raised it.
- **The work itself**, when sent as text, is kept on the desk as a private file.

## How it's kept safe

- The MCP server reaches the desk with a key kept in the desk's data folder, which git ignores. Only something already on this computer can read it.
- Web pages and browsers are turned away, even from this computer.
- An agent's name is what the agent reports about itself: the app's own name over MCP (or `INKFAST_AGENT_NAME`), and `agent` in a drop-folder file. Anything on this computer that can reach the MCP server or the drop folder can file under any name. That's fine for drafts, because a person reviews each one, but a name is the agent's word, and the desk shows it as "reported by the agent itself". A key for each agent would change that; it isn't built.
- A hosted version could later let cloud agents in through these same four tools, with a key for each agent. That isn't built.
