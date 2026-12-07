import { getSalts } from "@/engine/records";
import { proofOf, verify } from "@/engine/verify";

// Every visit reads what's stored right now. Never built ahead of time or cached.
export const dynamic = "force-dynamic";

const json = (body: unknown, status = 200) => new Response(`${JSON.stringify(body, null, 2)}\n`, { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const found = verify(id);
  if (found === null) return json({ id, message: "There's no receipt with that id." }, 404);
  if (found === "cant_check") return json({ id, message: "This receipt can't be checked right now. Treat that as a failure, not a pass." }, 500);
  if (found.receipt.status !== "stamped") return json({ id, signed: false, status: found.receipt.status, message: "Nobody has signed this, so there's nothing to check yet." });
  return json(proofOf(found.receipt, getSalts(found.db, id)));
}
