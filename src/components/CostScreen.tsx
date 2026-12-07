"use client";

import Link from "next/link";
import { useState } from "react";
import { costReport, dollars, type CostReport, type GroupBy, type Period } from "@/lib/costs";
import { dateNoYear, dateOnly, plural } from "@/lib/format";
import type { Receipt } from "@/lib/types";
import type { Week } from "@/lib/week";

type Props = { receipts: Receipt[]; companyName: string; timeZone: string; now: string; week: Week; kindLabels: Record<string, string> };

const PERIODS: { id: Period; label: string; where: string }[] = [
  { id: "week", label: "This week", where: "this week" },
  { id: "days30", label: "Last 30 days", where: "in the last 30 days" },
  { id: "all", label: "All time", where: "so far" },
];
const GROUPS: { id: GroupBy; label: string }[] = [
  { id: "outcome", label: "By outcome" },
  { id: "team", label: "By team" },
  { id: "kind", label: "By kind of work" },
  { id: "agent", label: "By AI agent" },
  { id: "tool", label: "By tool" },
];

/** The sentence under the answer. The biggest bill gets named, because an average can hide it. */
function detailOf(report: CostReport, where: string) {
  if (report.count === 0) return `Nothing signed ${where} has both a cost and an outcome yet. Once something does, the answer appears here.`;
  const bought = `${dollars(report.cents)} bought ${report.count} signed ${plural(report.count, "outcome", "outcomes")}.`;
  if (!report.biggest) return bought;
  return `${bought} One receipt, ${report.biggest.title}, was ${dollars(report.biggest.cents)} of that, and the typical outcome cost ${dollars(report.typicalCents)}.`;
}

export function CostScreen({ receipts, companyName, timeZone, now, week, kindLabels }: Props) {
  const [period, setPeriod] = useState<Period>("week");
  const [by, setBy] = useState<GroupBy>("outcome");
  const report = costReport(receipts, { period, by, now, timeZone, week, kindLabels });
  const where = PERIODS.find((p) => p.id === period)!.where;

  return (
    <div className="setup">
      <section className="home-verdict" aria-labelledby="answer">
        <div>
          <p className="question">What did AI work cost, and what did it buy?</p>
          <h1 id="answer" className="answer answer--long">
            {report.count ? `${dollars(report.eachCents)} for each thing it produced.` : "Nothing to count yet."}
          </h1>
        </div>
        <p className="home-detail" data-testid="cost-detail">
          {detailOf(report, where)}
        </p>
        <div className="field-group cost-period">
          <label htmlFor="cost-period">Over what time</label>
          <select id="cost-period" className="input" value={period} onChange={(event) => setPeriod(event.target.value as Period)}>
            {PERIODS.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </select>
        </div>
      </section>

      <section className="paper" aria-labelledby="tape-title">
        <h2 className="receipt-meta" id="tape-title">
          Cost per outcome
        </h2>
        <p className="receipt-meta tape-range">
          {companyName}.{report.first && report.last ? ` ${report.first === report.last ? dateOnly(report.first) : `${dateNoYear(report.first)} to ${dateOnly(report.last)}`}.` : ""}
        </p>
        <div className="action-row tape-groups" role="group" aria-label="Group the tape by">
          {GROUPS.map((group) => (
            <button key={group.id} type="button" className="button button--quiet" aria-pressed={by === group.id} onClick={() => setBy(group.id)}>
              {group.label}
            </button>
          ))}
        </div>
        {report.count > 0 ? (
          <div className="table-scroll">
            <table className="tape">
              <thead>
                <tr>
                  <th scope="col">Signed work</th>
                  <th scope="col">Count</th>
                  <th scope="col">Spent</th>
                  <th scope="col">Each</th>
                </tr>
              </thead>
              <tbody>
                {report.groups.map((group) => (
                  <tr key={group.key} data-group={group.label}>
                    <th scope="row">
                      <details className="tape-group">
                        <summary>{group.label}</summary>
                        <ul className="tape-items">
                          {group.items.map((item) => (
                            <li key={item.id}>
                              <Link href={`/receipts/${item.id}`}>{item.title}</Link>
                              <span className="figure">{dollars(item.cents)}</span>
                            </li>
                          ))}
                        </ul>
                      </details>
                    </th>
                    <td className="figure">{group.items.length}</td>
                    <td className="figure">{dollars(group.cents)}</td>
                    <td className="figure">
                      <strong>{dollars(group.eachCents)}</strong>
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <th scope="row">All signed outcomes</th>
                  <td className="figure">{report.count}</td>
                  <td className="figure">{dollars(report.cents)}</td>
                  <td className="figure">{dollars(report.eachCents)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        ) : (
          <p className="muted tape-empty">The tape prints once something signed has a cost and an outcome.</p>
        )}
        {by === "agent" && report.count > 0 && (
          <p className="field-note" data-testid="agent-note">
            An AI agent&apos;s name is what the agent reported about itself.
          </p>
        )}
        {report.overlap > 0 && (
          <p className="field-note" data-testid="overlap-note">
            {report.overlap === 1 ? "One receipt was" : `${report.overlap} receipts were`} made with more than one tool, so {report.overlap === 1 ? "it counts" : "each counts"} once under each tool. The groups add up to more than the total.
          </p>
        )}
        {report.rough > 0 && (
          <p className="field-note" data-testid="rough-note">
            {report.rough} of the {report.count} {report.rough === 1 ? "is a rough number" : "are rough numbers"}.
          </p>
        )}
        <dl className="fields tape-notes">
          <div data-note="open">
            <dt>Still open</dt>
            <dd>
              {report.open.count === 0
                ? "Nothing."
                : `${dollars(report.open.cents)} across ${report.open.count} ${plural(report.open.count, "receipt", "receipts")}${report.open.unknown ? `, and ${report.open.unknown} with no cost yet` : ""}. It counts once someone signs it.`}
            </dd>
          </div>
          <div data-note="no-outcome">
            <dt>No outcome yet</dt>
            <dd>
              {report.noOutcome.length === 0 ? (
                "Nothing. Signed work with no outcome would be listed here, so spend with nothing to show can't hide."
              ) : (
                <ul className="tape-items">
                  {report.noOutcome.map((item) => (
                    <li key={item.id}>
                      <Link href={`/receipts/${item.id}`}>{item.title}</Link>
                      <span className="figure">{dollars(item.cents)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </dd>
          </div>
          <div data-note="unknown">
            <dt>Cost unknown</dt>
            <dd>
              {report.unknownCost.length === 0 ? (
                "Nothing. A missing cost shows here, and never counts as $0."
              ) : (
                <ul className="tape-items">
                  {report.unknownCost.map((item) => (
                    <li key={item.id}>
                      <Link href={`/receipts/${item.id}`}>{item.title}</Link>
                    </li>
                  ))}
                </ul>
              )}
            </dd>
          </div>
          {report.pulled.length > 0 && (
            <div data-note="withdrawn">
              <dt>Withdrawn</dt>
              <dd>
                <ul className="tape-items">
                  {report.pulled.map((item) => (
                    <li key={item.id}>
                      <Link href={`/receipts/${item.id}`}>{item.title}</Link>
                      <span className="figure">{item.cents === null ? "Cost unknown" : dollars(item.cents)}</span>
                    </li>
                  ))}
                </ul>
                <span className="field-note block">Spent, and not counted as an outcome.</span>
              </dd>
            </div>
          )}
          <div data-note="agents">
            <dt>AI agents</dt>
            <dd>
              {report.agents.length === 0 ? (
                `No AI agent filed work ${where}. Work an agent files over MCP or the drop folder shows here.`
              ) : (
                <>
                  <ul className="tape-items">
                    {report.agents.map((tally) => (
                      <li key={tally.agent} data-agent={tally.agent}>
                        <span>
                          <strong>{tally.agent}</strong>: {tally.filed} filed, {tally.signed} signed, {tally.open} still open, {tally.withdrawn} withdrawn.
                        </span>
                        <span className="figure">{tally.costKnown === tally.filed ? dollars(tally.cents) : tally.costKnown === 0 ? "Cost unknown" : `${dollars(tally.cents)}, ${tally.filed - tally.costKnown} unknown`}</span>
                      </li>
                    ))}
                  </ul>
                  <span className="field-note block">Each name is what the agent reported about itself. A missing cost is never counted as $0.</span>
                </>
              )}
            </dd>
          </div>
          <div data-note="hours">
            <dt>People&apos;s time</dt>
            <dd>
              {report.hours} {plural(report.hours, "hour", "hours")} on signed work. Shown on its own, and never turned into dollars.
            </dd>
          </div>
        </dl>
      </section>
    </div>
  );
}
