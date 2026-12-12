import type { Status, TierLevel } from "@/lib/types";

const icon = { viewBox: "0 0 18 18", "aria-hidden": true, focusable: false } as const;

const TIER_SHAPES: Record<TierLevel, React.ReactNode> = {
  low: <circle cx="9" cy="9" r="5.5" fill="none" stroke="currentColor" strokeWidth="2" />,
  medium: <path d="M9 3 15.5 14.5h-13Z" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />,
  high: <path d="M9 1.5 16.5 9 9 16.5 1.5 9Z" fill="currentColor" />,
};

const TIER_WORD: Record<TierLevel, string> = { low: "Low", medium: "Medium", high: "High" };

/** A flask: this receipt was filed to try Inkfast out. A word and a shape, ink only. */
export function TestMark({ testId = "test-mark" }: { testId?: string }) {
  return (
    <span className="mark test-mark" data-testid={testId}>
      <svg {...icon}>
        <path d="M6.5 2h5M7.5 2v5L3.5 14.5c-.4.8.2 1.5 1 1.5h9c.8 0 1.4-.7 1-1.5L10.5 7V2" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinejoin="round" strokeLinecap="round" />
        <path d="M5.2 11.5h7.6" stroke="currentColor" strokeWidth="1.5" />
      </svg>
      Test
    </span>
  );
}

export function TierMark({ level, suffix = "" }: { level: TierLevel; suffix?: string }) {
  return (
    <span className="mark">
      <svg {...icon}>{TIER_SHAPES[level]}</svg>
      {TIER_WORD[level]}
      {suffix}
    </span>
  );
}

export const STATUS_WORD: Record<Status, string> = {
  stamped: "Stamped",
  waiting: "Waiting for a stamp",
  needs_fix: "Needs a fix",
  recorded: "Recorded",
  withdrawn: "Withdrawn",
};

export function StatusShape({ status }: { status: Status }) {
  switch (status) {
    case "stamped":
      return (
        <svg {...icon}>
          <circle cx="9" cy="9" r="8" fill="currentColor" />
          <path d="m5.2 9.3 2.6 2.6 5-5.4" fill="none" stroke="var(--paper)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
    case "waiting":
      return (
        <svg {...icon}>
          <circle cx="9" cy="9" r="7" fill="none" stroke="currentColor" strokeWidth="2" strokeDasharray="3 2.5" />
        </svg>
      );
    case "needs_fix":
      return (
        <svg {...icon}>
          <rect x="2" y="2" width="14" height="14" rx="1" fill="currentColor" />
          <path d="M9 5v5" stroke="var(--paper)" strokeWidth="2" strokeLinecap="round" />
          <circle cx="9" cy="13" r="1.2" fill="var(--paper)" />
        </svg>
      );
    case "withdrawn":
      return (
        <svg {...icon}>
          <circle cx="9" cy="9" r="7" fill="none" stroke="currentColor" strokeWidth="2" />
          <path d="M4.2 13.8 13.8 4.2" stroke="currentColor" strokeWidth="2" />
        </svg>
      );
    default:
      return (
        <svg {...icon}>
          <rect x="3" y="3" width="12" height="12" rx="1" fill="none" stroke="currentColor" strokeWidth="2" />
        </svg>
      );
  }
}

export function StatusMark({ status, label }: { status: Status; label?: string }) {
  return (
    <span className={`mark mark--strong mark--${status}`}>
      <StatusShape status={status} />
      {label ?? STATUS_WORD[status]}
    </span>
  );
}

export function CheckedShape({ checked }: { checked: boolean }) {
  return checked ? (
    <svg {...icon}>
      <path d="m3.5 9.5 3.6 3.6 7.4-8" fill="none" stroke="currentColor" strokeWidth="2.25" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  ) : (
    <svg {...icon}>
      <rect x="3" y="3" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="2" />
    </svg>
  );
}

export function FailedShape() {
  return (
    <svg {...icon}>
      <path d="m4 4 10 10M14 4 4 14" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
    </svg>
  );
}

export function GapShape() {
  return (
    <svg {...icon}>
      <rect x="2.5" y="2.5" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2" strokeDasharray="3 2.2" />
    </svg>
  );
}

/** Unknown: a question mark in a broken ring. Nothing on record says how it came out. */
export function UnknownShape() {
  return (
    <svg {...icon}>
      <circle cx="9" cy="9" r="6.75" fill="none" stroke="currentColor" strokeWidth="1.75" strokeDasharray="3 2.2" />
      <path d="M7 7.2a2 2 0 1 1 2.6 1.9c-.5.2-.6.5-.6 1.1" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" />
      <circle cx="9" cy="12.6" r="1" fill="currentColor" />
    </svg>
  );
}

/** Not applicable: a ring with a line through it. */
export function NotApplicableShape() {
  return (
    <svg {...icon}>
      <circle cx="9" cy="9" r="6.75" fill="none" stroke="currentColor" strokeWidth="1.75" />
      <path d="m4.4 13.6 9.2-9.2" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" />
    </svg>
  );
}

export function HiddenShape() {
  return (
    <svg {...icon}>
      <rect x="1.5" y="6" width="15" height="6" fill="currentColor" />
    </svg>
  );
}

/** Two bars, the way a ledger closes an entry. */
export function FinishedShape() {
  return (
    <svg {...icon}>
      <path d="M2 6h14M2 12h14" fill="none" stroke="currentColor" strokeWidth="2.5" />
    </svg>
  );
}

/** Sharing on: a dot sending out two rings. */
export function ShareShape() {
  return (
    <svg {...icon}>
      <circle cx="9" cy="9" r="2.2" fill="currentColor" />
      <path d="M5.2 5.2a5.4 5.4 0 0 0 0 7.6M12.8 5.2a5.4 5.4 0 0 1 0 7.6" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
      <path d="M2.8 2.8a8.8 8.8 0 0 0 0 12.4M15.2 2.8a8.8 8.8 0 0 1 0 12.4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}

export function AlertShape() {
  return (
    <svg {...icon}>
      <path d="M9 2 16.5 15.5h-15Z" fill="currentColor" />
      <path d="M9 7v4" stroke="var(--paper)" strokeWidth="1.75" strokeLinecap="round" />
      <circle cx="9" cy="13.2" r="1" fill="var(--paper)" />
    </svg>
  );
}

/** Where a seal would be, crossed out. Plain ink, a word beside it, because the stamp's color belongs to the stamp. */
export function BrokenSeal() {
  return (
    <svg className="broken-seal" viewBox="0 0 160 160" role="img" aria-label="The stamp does not match">
      <circle cx="80" cy="80" r="74" fill="none" stroke="currentColor" strokeWidth="2.5" strokeDasharray="8 7" />
      <path d="m56 56 48 48M104 56l-48 48" fill="none" stroke="currentColor" strokeWidth="5" strokeLinecap="round" />
    </svg>
  );
}

/**
 * The ink-drop mark: a navy square with a cream drop. Drawn inline so it follows the theme; dark mode inverts it
 * (cream square, navy drop) through --logo-square and --logo-drop.
 */
export function LogoMark({ className = "logo-mark" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 100 100" aria-hidden focusable={false} data-testid="logo-mark">
      <rect x="9.5" y="9.5" width="81" height="81" rx="17.55" fill="var(--logo-square)" />
      <rect x="16.25" y="16.25" width="67.5" height="67.5" rx="12.15" fill="none" stroke="var(--logo-drop)" strokeWidth="2.7" opacity="0.9" />
      <path d="M50 27.05C59.45 43.25 68.9 54.05 68.9 62.15 68.9 72.95 60.8 79.7 50 79.7S31.1 72.95 31.1 62.15C31.1 54.05 40.55 43.25 50 27.05Z" fill="var(--logo-drop)" />
      <circle cx="23" cy="77" r="1.89" fill="var(--logo-drop)" opacity="0.55" />
      <circle cx="74.3" cy="24.35" r="1.49" fill="var(--logo-drop)" opacity="0.5" />
    </svg>
  );
}

export function Wordmark() {
  return <LogoMark />;
}
