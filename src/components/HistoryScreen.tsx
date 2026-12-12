import { TestMark } from "./Marks";
import Link from "next/link";
import { Mascot } from "./Mascot";
import { countWord, plural } from "@/lib/format";
import type { Group, HistoryDay } from "@/lib/history";
import type { Week } from "@/lib/week";

type Props = {
  week: Week;
  isCurrent: boolean;
  days: HistoryDay[];
  total: number;
  count: number;
  people: string[];
  who: string;
  what: Group | "";
  groups: readonly { id: Group; label: string }[];
  earlier: string | null;
  later: string | null;
  tests?: boolean;
  hiddenTests?: number;
  /** Narrows to receipts waiting on this person now. Empty means everyone's. */
  waiting?: string;
  waitingNames?: string[];
};

const onDay = (day: string, options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-US", { ...options, timeZone: "UTC" }).format(new Date(`${day}T12:00:00Z`));
const dayHeading = (day: string) => onDay(day, { weekday: "long", month: "short", day: "numeric" });
const range = (week: Week) => `${onDay(week.start, { month: "short", day: "numeric" })} to ${onDay(week.end, { month: "short", day: "numeric", year: "numeric" })}`;

/** Read-only, all of it. The only form here narrows what's shown, and it's sent as an ordinary address. */
export function HistoryScreen({ week, isCurrent, days, total, count, people, who, what, groups, earlier, later, tests = false, hiddenTests = 0, waiting = "", waitingNames = [] }: Props) {
  const when = isCurrent ? "this week" : "that week";
  const filtered = !!who || !!what || !!waiting;
  const answer = !filtered
    ? count === 0
      ? `Nothing happened ${when}.`
      : `${countWord(count)} ${plural(count, "thing", "things")} happened ${when}.`
    : `${countWord(count)} of ${countWord(total).toLowerCase()} ${plural(total, "thing", "things")} ${when} ${count === 1 ? "matches" : "match"}.`;
  const query = new URLSearchParams({ ...(isCurrent ? {} : { week: week.start }), ...(who ? { who } : {}), ...(what ? { what } : {}), ...(waiting ? { waiting } : {}), ...(tests ? { tests: "1" } : {}) }).toString();

  return (
    <div className="history">
      <section className="home-verdict history-verdict" aria-labelledby="history-answer">
        <div>
          <p className="question">Can I see everything that happened {when}?</p>
          <h1 id="history-answer" className="answer answer--long">
            {answer}
          </h1>
        </div>
        <p className="home-detail" data-testid="history-week">
          Week of {range(week)}. This is the desk&apos;s own record of what happened. It can&apos;t be changed, and nothing on this page changes anything.
        </p>
        <form className="history-filters" method="get" action="/history" aria-label="Narrow it down">
          {!isCurrent && <input type="hidden" name="week" value={week.start} />}
          <div className="field-group field-group--small">
            <label htmlFor="history-who">Who</label>
            <select id="history-who" name="who" className="input" defaultValue={who}>
              <option value="">Everyone</option>
              {people.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          </div>
          <div className="field-group field-group--small">
            <label htmlFor="history-what">What</label>
            <select id="history-what" name="what" className="input" defaultValue={what}>
              <option value="">Everything</option>
              {groups.map((group) => (
                <option key={group.id} value={group.id}>
                  {group.label}
                </option>
              ))}
            </select>
          </div>
          {waitingNames.length > 0 && (
            <div className="field-group field-group--small">
              <label htmlFor="history-waiting">Waiting on</label>
              <select id="history-waiting" name="waiting" className="input" defaultValue={waiting}>
                <option value="">Anyone</option>
                {waitingNames.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
            </div>
          )}
          <label className="toggle history-tests">
            <input type="checkbox" role="switch" name="tests" value="1" defaultChecked={tests} />
            <span>Show test receipts</span>
          </label>
          <button type="submit" className="button">
            Show
          </button>
          {filtered && (
            <Link className="text-button" href={isCurrent ? "/history" : `/history?week=${week.start}`}>
              Show everything
            </Link>
          )}
        </form>
        {waiting && (
          <p className="field-note" data-testid="history-waiting-shown">
            Only receipts waiting on {waiting} now: to sign, to fix or to take the next step. {waiting} is the name you chose, not a login.
          </p>
        )}
        {tests && (
          <p className="field-note" data-testid="history-tests-shown">
            Test receipts are shown, marked Test. The spreadsheet below includes them too.
          </p>
        )}
        {hiddenTests > 0 && (
          <p className="field-note" data-testid="history-tests-hidden">
            {hiddenTests === 1 ? "One thing that happened to a test receipt is" : `${hiddenTests} things that happened to test receipts are`} left out. Turn on Show test receipts to see {hiddenTests === 1 ? "it" : "them"}.
          </p>
        )}
        <p className="history-moves">
          {earlier && <Link href={`/history?week=${earlier}`}>The week before</Link>}
          {later !== null && <Link href={later ? `/history?week=${later}` : "/history"}>{later ? "The week after" : "Back to this week"}</Link>}
          <a href={`/api/desk/history${query ? `?${query}` : ""}`} download>
            Download this as a spreadsheet (CSV)
          </a>
        </p>
      </section>

      <section className="paper history-roll" aria-label={`What happened ${when}`}>
        {days.length === 0 ? (
          <div className="empty-state">
          <Mascot pose="pose-paper-trail" />
          <p className="field-main" data-testid="history-empty">
            {filtered ? `Nothing ${when} matches. Choose Everyone, Everything and Anyone to see it all.` : `Nothing was recorded ${when}.${earlier ? " The week before has more." : ""}`}
          </p>
          </div>
        ) : (
          days.map((day) => (
            <section key={day.day} aria-labelledby={`day-${day.day}`} className="history-day">
              <h2 id={`day-${day.day}`} className="paper-title">
                {dayHeading(day.day)}
              </h2>
              <ol className="history-list">
                {day.lines.map((line) => (
                  <li key={line.seq}>
                    <time className="history-time figure" dateTime={line.at}>
                      {line.time}
                    </time>
                    <span className="history-text">
                      {line.test && <><TestMark testId="history-test" />{" "}</>}
                      {line.text}
                      {line.link && (
                        <>
                          {" "}
                          <Link href={line.link.href}>
                            Open it<span className="sr-only">: {line.link.label}</span>
                          </Link>
                        </>
                      )}
                    </span>
                  </li>
                ))}
              </ol>
            </section>
          ))
        )}
      </section>
    </div>
  );
}
