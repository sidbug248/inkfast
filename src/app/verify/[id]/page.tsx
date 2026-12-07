import type { Metadata } from "next";
import { shareState } from "@/engine/share";
import { notFound } from "next/navigation";
import { VerifyCantCheck, VerifyScreen } from "@/components/VerifyScreen";
import { stampedCopies } from "@/engine/stamp-pdf";
import { verify } from "@/engine/verify";
import { plainLabels } from "@/engine/view";
import { ogFacts } from "@/lib/og-facts";
import { redactPlain } from "@/lib/plain-verify";
import { redact } from "@/lib/redact";

type Props = { params: Promise<{ id: string }>; searchParams: Promise<{ fp?: string | string[]; n?: string | string[]; head?: string | string[] }> };

// Every visit rechecks what's stored right now. A verify page is never built ahead of time or cached.
export const dynamic = "force-dynamic";

const firstOf = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  const { id } = await params;
  const query = await searchParams;
  const fp = firstOf(query.fp);
  const chain = { n: firstOf(query.n), head: firstOf(query.head) };
  const found = verify(id, fp, chain);
  if (!found || found === "cant_check") return { title: "Verify", robots: { index: false, follow: false } };
  // The preview a pasted link unfurls into. Built from the redacted receipt, and judged with the link's own
  // fingerprint, so the preview can never say yes where the page says no.
  const { receipt, company, result } = found;
  const facts = ogFacts(redact(receipt), company.name, result, company.time_zone, found.today);
  const image = {
    url: `/verify/${encodeURIComponent(id)}/opengraph-image${fp === undefined ? "" : `?fp=${encodeURIComponent(fp)}`}${chain.n !== undefined || chain.head !== undefined ? `${fp === undefined ? "?" : "&"}n=${encodeURIComponent(chain.n ?? "")}&head=${encodeURIComponent(chain.head ?? "")}` : ""}`,
    width: 1200,
    height: 630,
    alt: "A receipt from Inkfast, with its stamp",
    type: "image/png",
  };
  // Shared from Setup, a preview has to load from the door, not from this computer's own address.
  const sharing = shareState();
  return {
    ...(sharing.on && sharing.how === "setup" ? { metadataBase: new URL(sharing.url) } : {}),
    title: `Verify: ${receipt.work.title}`,
    description: facts.signed,
    robots: { index: false, follow: false },
    openGraph: { title: `${receipt.work.title}: a receipt from ${company.name}`, description: facts.signed, type: "article", images: [image] },
    twitter: { card: "summary_large_image", title: `${receipt.work.title}: a receipt from ${company.name}`, description: facts.signed, images: [image] },
  };
}

export default async function VerifyPage({ params, searchParams }: Props) {
  const { id } = await params;
  const query = await searchParams;
  const found = verify(id, firstOf(query.fp), { n: firstOf(query.n), head: firstOf(query.head) });
  if (!found) notFound();
  if (found === "cant_check") return <VerifyCantCheck />;
  const redacted = redact(found.receipt);
  return (
    <VerifyScreen
      receipt={redacted}
      companyName={found.company.name}
      timeZone={found.company.time_zone}
      sample={found.sample}
      result={found.result}
      plain={redactPlain(found.plain, redacted.redacted)}
      plainLabels={plainLabels()}
      replacement={found.replacement}
      copies={found.receipt.stamp ? stampedCopies(found.db, id) : []}
      today={found.today}
    />
  );
}
