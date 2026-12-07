import { refuseRead } from "@/engine/guard";
import { getFile } from "@/engine/records";
import { deskContext } from "@/engine/view";

/** The work itself, for whoever is at the desk. Always a download, so a file can never run as part of this site. */
export async function GET(request: Request, { params }: { params: Promise<{ sha: string }> }) {
  const reason = refuseRead(request);
  if (reason) return Response.json({ error: reason }, { status: 403 });
  const { sha } = await params;
  const file = getFile(deskContext().db, sha);
  if (!file) return Response.json({ error: "That file isn't on this desk." }, { status: 404 });
  const name = (file.name ?? `work-${sha.slice(0, 8)}.txt`).replace(/[^\w.\- ]+/g, "_");
  return new Response(Buffer.from(file.bytes), {
    headers: {
      "Content-Type": "application/octet-stream",
      "Content-Disposition": `attachment; filename="${name}"`,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "no-store",
    },
  });
}
