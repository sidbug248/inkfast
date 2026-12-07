import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ImageResponse } from "next/og";
import { verify } from "@/engine/verify";
import { fingerprint } from "@/lib/format";
import { drawable, ogFacts } from "@/lib/og-facts";
import { redact } from "@/lib/redact";
import { sealRings } from "@/lib/seal";

/**
 * The picture a pasted verify link unfurls into, in Slack, email or LinkedIn: the receipt with its
 * seal. It is drawn from the redacted receipt only, so the same rules that keep private sources,
 * cost and outcome off the verify page keep them out of the preview.
 *
 * It reads the fingerprint in the link too, the same way the page does. A link shared from a signed receipt
 * that no longer matches unfurls into a no, never a seal the page itself would refuse.
 */
export const dynamic = "force-dynamic";

const size = { width: 1200, height: 630 };

const DESK = "#dedbd3";
const PAPER = "#fbfaf7";
const INK = "#111317";
const MUTED = "#4f5c64";
const RULE = "#786048";
const STAMP = "#355f9c";

/** The typeface, read from this repo. Drawing a preview asks no other server for anything. */
const FONT = "Atkinson Hyperlegible Next";
const fonts = ([400, 700] as const).map((weight) => {
  const file = readFileSync(join(process.cwd(), /*turbopackIgnore: true*/ "public", "fonts", `atkinson-next-${weight}.ttf`));
  return { name: FONT, data: file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer, weight, style: "normal" as const };
});

const NOT_FOUND = () => new Response("Not found", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8" } });

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const query = new URL(request.url).searchParams;
  const fp = query.get("fp") ?? undefined;
  const found = verify(id, fp, { n: query.get("n"), head: query.get("head") });
  if (!found || found === "cant_check") return NOT_FOUND();
  const facts = ogFacts(redact(found.receipt), found.company.name, found.result, found.company.time_zone, found.today);
  const rings = facts.digest ? sealRings(facts.digest) : [];

  return new ImageResponse(
    (
      <div style={{ display: "flex", width: "100%", height: "100%", background: DESK, padding: 48, fontFamily: FONT, color: INK }}>
        <div style={{ display: "flex", flex: 1, background: PAPER, padding: "44px 52px", boxShadow: "0 18px 30px rgba(40,30,10,0.3)" }}>
          <div style={{ display: "flex", flexDirection: "column", flex: 1, paddingRight: 40 }}>
            <div style={{ display: "flex", fontSize: 22, color: MUTED, letterSpacing: 2 }}>{drawable(facts.company.toUpperCase())}</div>
            <div style={{ display: "flex", fontSize: 54, fontWeight: 700, lineHeight: 1.1, marginTop: 14, letterSpacing: -1 }}>{facts.title}</div>
            <div style={{ display: "flex", height: 2, background: RULE, marginTop: 28, opacity: 0.5 }} />
            <div style={{ display: "flex", fontSize: 28, marginTop: 24, lineHeight: 1.35 }}>{facts.signed}</div>
            <div style={{ display: "flex", flexDirection: "column", marginTop: "auto", fontSize: 24, color: MUTED, lineHeight: 1.5 }}>
              {facts.tier && <div style={{ display: "flex" }}>{facts.tier}.</div>}
              {facts.checks && <div style={{ display: "flex" }}>{facts.checks}.</div>}
              <div style={{ display: "flex", marginTop: 10, fontSize: 20 }}>Verify link. No account needed. Private details are not in this picture.</div>
            </div>
          </div>
          <div style={{ display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", width: 300 }}>
            {facts.digest ? (
              <div style={{ display: "flex", position: "relative", width: 280, height: 280, transform: "rotate(-8deg)" }}>
                <svg width="280" height="280" viewBox="0 0 160 160">
                  <circle cx="80" cy="80" r="77" fill="none" stroke={STAMP} strokeWidth="3.5" />
                  <circle cx="80" cy="80" r="71.5" fill="none" stroke={STAMP} strokeWidth="1" />
                  {rings.map((d, index) => (
                    <path key={index} d={d} fill="none" stroke={STAMP} strokeWidth="0.75" />
                  ))}
                  <circle cx="80" cy="80" r="50" fill={PAPER} stroke={STAMP} strokeWidth="1.5" />
                </svg>
                <div style={{ display: "flex", position: "absolute", inset: 0, flexDirection: "column", alignItems: "center", justifyContent: "center", color: STAMP }}>
                  <div style={{ display: "flex", fontSize: 18 }}>Signed</div>
                  <div style={{ display: "flex", fontSize: 28, fontWeight: 700, marginTop: 4 }}>{facts.mark}</div>
                  <div style={{ display: "flex", fontSize: 18, marginTop: 4 }}>{facts.date}</div>
                </div>
              </div>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", alignItems: "center", color: MUTED }}>
                <svg width="220" height="220" viewBox="0 0 160 160">
                  <circle cx="80" cy="80" r="74" fill="none" stroke={RULE} strokeWidth="2.5" strokeDasharray="8 7" />
                </svg>
                <div style={{ display: "flex", fontSize: 22, marginTop: 8 }}>{facts.noSeal}</div>
              </div>
            )}
            {facts.digest && (
              <div style={{ display: "flex", fontSize: 17, color: MUTED, marginTop: 10, letterSpacing: 1 }}>{fingerprint(facts.digest)}</div>
            )}
          </div>
        </div>
      </div>
    ),
    { ...size, fonts, headers: { "Cache-Control": "no-store" } },
  );
}
