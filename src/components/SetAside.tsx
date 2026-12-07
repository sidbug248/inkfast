import Link from "next/link";
import { dateOnly } from "@/lib/format";

export type AsideRescue = { id: string; name: string; reason: string; by: string; at: string };

/** Rescues that were set aside. They are kept, they don't change, and they aren't counted with the pilots above. */
export function SetAside({ rescues }: { rescues: AsideRescue[] }) {
  if (rescues.length === 0) return null;
  return (
    <section className="paper aside-paper" aria-labelledby="aside-title" data-testid="set-aside">
      <h2 id="aside-title" className="paper-title" tabIndex={-1}>
        Set aside
      </h2>
      <p className="field-note">Kept on this desk, with the reason. A rescue that was set aside doesn&apos;t change any more. Open one to read its report and its rebuilt receipts as they were.</p>
      <ul className="aside-list">
        {rescues.map((rescue) => (
          <li key={rescue.id}>
            <Link className="field-main" href={`/rescue/${rescue.id}`}>
              {rescue.name}
            </Link>
            . Set aside by {rescue.by} on {dateOnly(rescue.at)}. Why: {rescue.reason}
          </li>
        ))}
      </ul>
    </section>
  );
}
