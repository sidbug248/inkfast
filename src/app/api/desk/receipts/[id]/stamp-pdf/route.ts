import { deskRoute } from "@/engine/guard";
import { verifyBase } from "@/engine/share";
import { stampPdfFor } from "@/engine/stamp-pdf";
import { deskContext } from "@/engine/view";
import { readReceipt } from "@/engine/desk";
import { verifyPath } from "@/lib/verify-link";

/** Stamps a signed receipt onto a PDF and sends the stamped copy back. The original file isn't kept. */
export const POST = deskRoute<{ id: string }>(async (body, { id }) => {
  const { db, company } = deskContext();
  const receipt = readReceipt(db, id);
  // The QR code opens the verify link at the address people can reach: the share door when sharing is on, otherwise
  // the address Inkfast was told it lives at, otherwise this computer.
  const base = verifyBase();
  const link = `${base}${receipt ? verifyPath(receipt) : `/verify/${id}`}`;
  const by = typeof body.by === "string" && body.by.trim() ? body.by.trim().slice(0, 120) : "Someone at the desk";
  return stampPdfFor(db, id, body, link, company.name, by);
});
