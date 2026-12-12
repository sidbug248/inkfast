/**
 * The stamp mascot. It shows up where the app talks to the person: a welcome, an empty state, a gap, a decision.
 * Decorative only: the words beside it say everything, so it is hidden from screen readers. Never printed, and never
 * on a PDF. The top bar and the verify page carry the logo mark instead.
 */
export type Pose =
  | "pose-hello"
  | "pose-off-duty"
  | "pose-paper-trail"
  | "pose-missing-evidence"
  | "pose-no-ink-no-go"
  | "pose-approved"
  | "pose-reviewing"
  | "main-mascot-footprints";

export function Mascot({ pose, size = "md", className = "" }: { pose: Pose; size?: "sm" | "md" | "lg"; className?: string }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img className={`mascot mascot--${size} no-print${className ? ` ${className}` : ""}`} src={`/brand/${pose}.svg`} alt="" aria-hidden width={400} height={320} decoding="async" data-pose={pose} />
  );
}
