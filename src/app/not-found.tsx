import Link from "next/link";

export default function NotFound() {
  return (
    <main id="main" className="desk-main">
      <div className="paper" style={{ marginTop: "2rem" }}>
        <h1 style={{ fontSize: "var(--text-xl)", marginBottom: "0.5rem" }}>We can&apos;t find that receipt</h1>
        <p>Check the link you were given. If it still doesn&apos;t work, ask the person who sent it for a new one.</p>
        <p style={{ marginTop: "1rem" }}>
          <Link href="/">Go to this week&apos;s receipts</Link>
        </p>
      </div>
    </main>
  );
}
