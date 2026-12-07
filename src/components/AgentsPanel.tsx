"use client";

// Setup's list of AI agents that have filed drafts on this desk, with one switch each. An agent can file and add
// to drafts. It never signs. Switching one off stops new drafts from it; what it filed stays as it is.
import { useRouter } from "next/navigation";
import { useState } from "react";
import { deskPost } from "@/lib/desk-api";
import { countWord, plural, whenWords } from "@/lib/format";

export type AgentListing = { name: string; enabled: boolean; via: "mcp" | "inbox"; first_seen: string; last_seen: string; drafts: number };

export function AgentsPanel({ agents, now }: { agents: AgentListing[]; now: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState("");

  const flip = async (name: string, enabled: boolean) => {
    setBusy(name);
    setError("");
    const reply = await deskPost("/api/desk/agents", { name, enabled });
    setBusy("");
    if (!reply.ok) {
      setError(reply.error);
      return;
    }
    setNote(enabled ? `${name} can file drafts again.` : `${name} is off. This desk won't take new drafts from it. What it filed stays as it is.`);
    router.refresh();
  };

  return (
    <section className="paper" aria-labelledby="agents-title" data-testid="agents-panel">
      <h2 className="paper-title" id="agents-title">
        AI agents that file drafts
      </h2>
      <p className="setup-policy-why">
        An AI agent on this computer can file a draft receipt for work it did, and add to it while nobody has signed it. It can&apos;t sign, approve or withdraw anything: a named person does that here. How to connect one is in docs/agents.md, in the Inkfast folder.
      </p>
      <p className="field-note" data-testid="agents-names-note">
        Each name below is reported by the agent itself. Anything on this computer that can reach the MCP server or the drop folder can file under any name, so treat a name as the agent&apos;s word. A person still reviews every draft.
      </p>
      {agents.length === 0 ? (
        <p className="field-note" data-testid="no-agents">
          No agent has filed a draft yet. Once one does, it&apos;s listed here with a switch to turn it off.
        </p>
      ) : (
        <ul className="agent-list">
          {agents.map((agent) => (
            <li key={agent.name}>
              <label className="toggle">
                <input type="checkbox" role="switch" checked={agent.enabled} disabled={busy === agent.name} aria-describedby={`agent-${agent.name.replace(/\W+/g, "-")}`} onChange={(event) => void flip(agent.name, event.target.checked)} />
                <span>
                  {agent.name} <span className="toggle-state" aria-hidden>{agent.enabled ? "on" : "off"}</span>
                </span>
              </label>
              <p className="field-note" id={`agent-${agent.name.replace(/\W+/g, "-")}`}>
                {agent.enabled ? "Can file drafts." : "Off: drafts from it are turned away."} {countWord(agent.drafts)} {plural(agent.drafts, "draft", "drafts")} filed, {agent.via === "mcp" ? "through MCP" : "through the drop folder"}. Last seen {whenWords(agent.last_seen, now)}.
              </p>
            </li>
          ))}
        </ul>
      )}
      <p className="field-main" role="status" data-testid="agents-status">
        {note}
      </p>
      {error && <p className="field-error">{error}</p>}
    </section>
  );
}
