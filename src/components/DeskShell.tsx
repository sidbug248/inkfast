"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { demo } from "@/lib/demo-store";
import { useNavMark } from "@/lib/nav-mark";
import { deskPost } from "@/lib/desk-api";
import { setTimeZone, timeOnly } from "@/lib/format";
import { AlertShape, ShareShape, Wordmark } from "./Marks";
import { PinnedPanels } from "./PinnedPanels";
import { ShortcutHelp } from "./ShortcutHelp";
import { ThemeToggle } from "./ThemeToggle";
import { Toaster } from "./Toaster";

// A go or no-go receipt has an ordinary receipt address, so the layout says when one belongs under Pilot rescue.
const NAV = [
  { href: "/", label: "This week", match: (path: string, rescue: boolean) => !rescue && (path === "/" || path.startsWith("/receipts/r-") || path.startsWith("/receipts/new")) },
  { href: "/rescue", label: "Pilot rescue", match: (path: string, rescue: boolean) => rescue || path.startsWith("/rescue") || path.startsWith("/receipts/rb-") },
  { href: "/costs", label: "Cost per outcome", match: (path: string) => path.startsWith("/costs") },
  { href: "/policy", label: "Policy", match: (path: string) => path.startsWith("/policy") },
  { href: "/history", label: "History", match: (path: string) => path.startsWith("/history") },
  { href: "/setup", label: "Setup", match: (path: string) => path.startsWith("/setup") },
];

export function DeskShell({ children, sample, companyName, timeZone, sharingUrl, deskOnNetwork = false, rescuePath, readOnly = false }: { children: React.ReactNode; sample: boolean; companyName: string; timeZone: string; sharingUrl?: string; deskOnNetwork?: boolean | string; rescuePath?: string; readOnly?: boolean }) {
  setTimeZone(timeZone);
  const pathname = usePathname();
  // The frame is drawn once and kept as pages change, so what the server said on arrival only counts on that page.
  const marked = useNavMark();
  const underRescue = marked?.path === pathname ? marked.rescue : rescuePath === pathname;
  const router = useRouter();

  const reset = async () => {
    const reply = await deskPost("/api/desk/demo/reset");
    if (!reply.ok) return;
    demo.reset();
    router.refresh();
  };

  const switchTo = async (viewing: "desk" | "demo") => {
    const reply = await deskPost("/api/desk/viewing", { viewing });
    if (!reply.ok) return;
    router.push("/");
    router.refresh();
  };

  return (
    <div className="shell">
      <PinnedPanels />
      <a className="skip-link" href="#main">
        Skip to main content
      </a>
      {sample && (
        <div className="sample-strip no-print" role="region" aria-label="Sample desk" data-testid="sample-strip">
          {readOnly ? (
            <p>
              <strong>Sample desk.</strong> {companyName} is a made-up company, and nothing here is real. This public copy is for looking around, so nothing on it can be changed. To try signing, run Inkfast on your own computer.
            </p>
          ) : (
            <>
              <p>
                <strong>Sample desk.</strong> {companyName} is a made-up company, and nothing here is real. Your own desk isn&apos;t touched by anything you do here.
              </p>
              <button type="button" className="text-button" onClick={() => switchTo("desk")}>
                Back to your desk
              </button>
            </>
          )}
        </div>
      )}
      {(deskOnNetwork || sharingUrl) && (
        <div className="network-strip no-print" role="region" aria-label="On your network">
          {deskOnNetwork && (
            <p data-testid="desk-on-network">
              <AlertShape />
              {typeof deskOnNetwork === "string" ? (
                <>
                  <strong>Whole desk on your network until {timeOnly(deskOnNetwork)}.</strong> Anyone on your network can read and sign here until then, because there are no logins. Then it goes back to this computer only. To stop sooner, close Inkfast.
                </>
              ) : (
                <>
                  <strong>Whole desk on your network.</strong> Anyone on your network can read and sign here, because there are no logins. Close Inkfast and start it the usual way to stop.
                </>
              )}
            </p>
          )}
          {sharingUrl && (
            <p data-testid="sharing-on">
              <ShareShape />
              <strong>Sharing on.</strong> Verify links are open on your network at {sharingUrl}. Only verify pages get through. <Link href="/setup#sharing-title">Sharing is in Setup</Link>
            </p>
          )}
        </div>
      )}
      <header className="topbar no-print">
        <Link className="wordmark" href="/" aria-label="Inkfast, this week">
          <Wordmark />
          Inkfast
        </Link>
        <nav className="topnav" aria-label="Main">
          <ul>
            {NAV.map((item) => (
              <li key={item.href}>
                <Link href={item.href} aria-current={item.match(pathname, underRescue) ? "page" : undefined}>
                  {item.label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
        <div className="topbar-end">
          <ThemeToggle />
          <ShortcutHelp />
        </div>
      </header>
      <main id="main" className="desk-main" tabIndex={-1}>
        {children}
      </main>
      <Toaster />
      <footer className="desk-footer no-print">
        {sample && (
          <>
            <span>Sample data. {companyName} is a made-up company.</span>
            {!readOnly && (
              <button type="button" className="text-button" onClick={reset}>
                Reset the sample data
              </button>
            )}
          </>
        )}
        {!sample && (
          <button type="button" className="text-button" onClick={() => switchTo("demo")}>
            Look around with Larkmoor
          </button>
        )}
        <span>Inkfast is free and open source under the Apache 2.0 license.</span>
      </footer>
    </div>
  );
}
