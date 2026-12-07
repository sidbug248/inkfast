"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { deskPost } from "@/lib/desk-api";
import { countWord, money, plural } from "@/lib/format";
import { presetById, presets } from "@/lib/policies";
import { movesBetween, type Move } from "@/lib/policy";
import type { Preset, TierLevel } from "@/lib/types";

const TIER_WORD: Record<TierLevel, string> = { low: "Low", medium: "Medium", high: "High" };

const describeMoves = (moves: Move[]) =>
  moves.length === 0
    ? "No open receipts change tier."
    : `${countWord(moves.length)} open ${plural(moves.length, "receipt moves", "receipts move")}: ${moves
        .map((m) => `${m.title}, from ${TIER_WORD[m.from]} to ${TIER_WORD[m.to]}`)
        .join("; ")}.`;

export type OpenWork = { id: string; title: string; kind: string; stated?: { agent: string; suggested_risk?: "low" | "medium" | "high" } };

/** What's chosen and what would move. Setup and the Policy tab share it, so they can't drift apart. */
export function usePolicyChoice(storedId: Preset["id"], open: OpenWork[]) {
  const router = useRouter();
  const [activeId, setActiveId] = useState(storedId);
  const active = presetById(activeId);
  const [choiceId, setChoiceId] = useState<Preset["id"] | null>(null);
  const [result, setResult] = useState<{ name: string; moves: Move[] } | null>(null);
  const [problem, setProblem] = useState("");

  // What the server says wins, as when Larkmoor is reset from the footer.
  useEffect(() => setActiveId(storedId), [storedId]);

  const choice = presetById(choiceId ?? activeId);
  const moves = movesBetween(open, active, choice);

  const apply = async () => {
    const reply = await deskPost("/api/desk/policy", { policy: choice.id });
    if (!reply.ok) {
      setProblem(reply.error);
      return;
    }
    setProblem("");
    setActiveId(choice.id);
    router.refresh();
    setResult({ name: choice.name, moves });
    setChoiceId(null);
  };

  const pick = (id: Preset["id"]) => {
    setChoiceId(id);
    setResult(null);
  };

  return { active, choice, changing: choice.id !== active.id, moves, result, problem, apply, pick };
}

export function PolicyChooser({ policy, resultLevel = 2 }: { policy: ReturnType<typeof usePolicyChoice>; resultLevel?: 2 | 3 }) {
  const { active, choice, changing, moves, result, problem, apply, pick } = policy;
  const resultHeading = useRef<HTMLHeadingElement>(null);
  const ResultTitle = resultLevel === 3 ? "h3" : "h2";

  // Focus follows the result the moment it exists, however long the save took.
  useEffect(() => {
    if (result) resultHeading.current?.focus();
  }, [result]);

  return (
    <>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (changing) apply();
        }}
      >
        <fieldset className="preset-list">
          <legend className="field-main preset-legend">Choose a policy</legend>
          {presets.map((preset) => (
            <label key={preset.id} className="preset">
              <input
                type="radio"
                name="preset"
                value={preset.id}
                checked={choice.id === preset.id}
                aria-labelledby={`preset-${preset.id}-name`}
                aria-describedby={`preset-${preset.id}-summary preset-${preset.id}-limits`}
                onChange={() => pick(preset.id)}
              />
              <span>
                <span className="preset-name" id={`preset-${preset.id}-name`}>
                  {preset.name}
                  {preset.id === active.id && <span className="preset-current">Your policy now</span>}
                </span>
                <span className="block" id={`preset-${preset.id}-summary`}>
                  {preset.summary}
                </span>
                <span className="preset-limits block" id={`preset-${preset.id}-limits`}>
                  Flags a stalled pilot after {preset.stall_days} days and spend over {money(preset.spend_budget_usd)}.
                </span>
              </span>
            </label>
          ))}
        </fieldset>

        {changing && (
          <div className="policy-actions">
            <p className="policy-change">{describeMoves(moves)} Stamped receipts keep the tier they were signed under.</p>
            <button type="submit" className="button button--primary">
              Use {choice.name}
            </button>
          </div>
        )}
      </form>

      <div role="status" className="policy-status">
        {problem && <p className="field-error">{problem}</p>}
        {result && (
          <div className="policy-result">
            <ResultTitle className="field-main policy-result-title" tabIndex={-1} ref={resultHeading}>
              {result.name} is now your policy.
            </ResultTitle>
            <p>{describeMoves(result.moves)}</p>
            <p>
              <Link href="/">See what this means for this week</Link>
            </p>
          </div>
        )}
      </div>
    </>
  );
}
