"use client";

import { kinds } from "@/lib/policies";
import type { Preset, TierLevel } from "@/lib/types";
import { TierMark } from "./Marks";
import { PolicyChooser, usePolicyChoice, type OpenWork } from "./PolicyChooser";

const TIER_ORDER: TierLevel[] = ["low", "medium", "high"];

export function PolicyScreen({ activeId, open }: { activeId: Preset["id"]; open: OpenWork[] }) {
  const policy = usePolicyChoice(activeId, open);
  const { active, choice } = policy;

  return (
    <div className="policy">
      <section className="policy-intro" aria-labelledby="policy-answer">
        <div>
          <p className="question">How much checking does your work need?</p>
          <h1 id="policy-answer" className="answer answer--long">
            Your policy is {active.name}.
          </h1>
        </div>
        <p className="home-detail rescue-because">Policy sets every risk tier. No AI tool can change a tier, or lower its own.</p>
        <PolicyChooser policy={policy} />
      </section>

      <section className="paper policy-tables" aria-labelledby="rules-title">
        <h2 id="rules-title" className="paper-title policy-rules-title">
          What {choice.name} asks for
        </h2>
        <table className="rule-table">
          <caption>What each tier needs</caption>
          <thead>
            <tr>
              <th scope="col">Tier</th>
              <th scope="col">Before work is done</th>
            </tr>
          </thead>
          <tbody>
            {TIER_ORDER.map((level) => (
              <tr key={level}>
                <th scope="row">
                  <TierMark level={level} />
                </th>
                <td>{choice.tiers[level].rule}</td>
              </tr>
            ))}
          </tbody>
        </table>

        <table className="rule-table">
          <caption>Which work sits in which tier</caption>
          <thead>
            <tr>
              <th scope="col">Kind of work</th>
              <th scope="col">Tier</th>
            </tr>
          </thead>
          <tbody>
            {kinds.map((kind) => (
              <tr key={kind.id}>
                <th scope="row">{kind.label}</th>
                <td>
                  <TierMark level={choice.kinds[kind.id]} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}
