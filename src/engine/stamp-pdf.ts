import { isTest } from "@/lib/policies";
// Stamping a signed receipt onto the deliverable itself: a band added below the last page of a PDF, holding a
// small seal, a few plain lines and a QR code that opens the verify link. The band is new space, so it never
// covers what's on the page. The receipt's id and fingerprint go into the PDF's own document information, so
// "Check a file" can find them without reading the page. Runs only on the server, with nothing sent anywhere.
import { createHash } from "node:crypto";
import { hasOrigin, originShort } from "@/lib/model-origin";
import { PDFDocument, PDFName, PDFString, rgb, StandardFonts, type PDFDict } from "pdf-lib";
import qrcode from "qrcode-generator";
import type { DatabaseSync } from "node:sqlite";
import { isGap, withdrawnAfterSigning, type Receipt } from "@/lib/types";
import { nowOn, readReceipt, Refused } from "./desk";
import { logEvent } from "./records";

/** How much room the stamp adds below the last page, in points (72 to an inch). */
export const BAND = 96;
/** The largest PDF Inkfast stamps. */
export const MAX_PDF_BYTES = 20 * 1024 * 1024;

const INK = rgb(0.067, 0.071, 0.086);
const STAMP = rgb(0.208, 0.373, 0.612); // EF Blue, the stamp's own colour.

/** The standard PDF fonts only draw Latin-1. Anything else becomes a plain stand-in, so a title can't break the stamp. */
const latin = (text: string) => text.normalize("NFC").replace(/[\u2018\u2019]/g, "'").replace(/[\u201C\u201D]/g, '"').replace(/[\u2013\u2014]/g, "-").replace(/[^\u0020-\u007E\u00A0-\u00FF]/g, "?");

export type StampFacts = { id: string; title: string; company: string; signer: string; signedAt: string; digest: string; link: string; models?: string };

export async function stampPdf(bytes: Uint8Array, facts: StampFacts): Promise<Uint8Array> {
  let doc: PDFDocument;
  try {
    doc = await PDFDocument.load(bytes, { updateMetadata: false });
  } catch (error) {
    if (String(error).includes("encrypted")) throw new Refused(422, "That PDF is locked with a password, so Inkfast can't stamp it. Nothing was changed.");
    throw new Refused(422, "That file isn't a PDF Inkfast can read. Nothing was changed.");
  }
  const pages = doc.getPages();
  if (!pages.length) throw new Refused(422, "That PDF has no pages. Nothing was changed.");
  const page = pages[pages.length - 1];
  // New room below the page: the page grows downward and everything on it stays exactly where it was, so the stamp
  // is drawn only in space that didn't exist before. Nothing is moved, and nothing is drawn over.
  const media = page.getMediaBox();
  const width = media.width;
  page.setMediaBox(media.x, media.y - BAND, media.width, media.height + BAND);
  const crop = page.getCropBox();
  page.setCropBox(crop.x, Math.min(crop.y, media.y) - BAND, crop.width, crop.height + (crop.y - Math.min(crop.y, media.y)) + BAND);
  // Every height below is measured from the new bottom edge.
  const floor = media.y - BAND;

  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const left = 24;
  page.drawLine({ start: { x: media.x + left, y: floor + BAND - 6 }, end: { x: media.x + width - left, y: floor + BAND - 6 }, thickness: 0.6, color: INK, dashArray: [3, 2] });

  // The seal: two rings and the signer's mark, in the stamp's colour.
  const sealX = media.x + left + 34;
  const sealY = floor + BAND / 2 - 2;
  page.drawCircle({ x: sealX, y: sealY, size: 30, borderColor: STAMP, borderWidth: 2 });
  page.drawCircle({ x: sealX, y: sealY, size: 24, borderColor: STAMP, borderWidth: 0.8 });
  const mark = latin(facts.signer.split(/\s+/).map((part) => part[0] ?? "").join("").slice(0, 3).toUpperCase());
  page.drawText(mark, { x: sealX - bold.widthOfTextAtSize(mark, 14) / 2, y: sealY - 5, size: 14, font: bold, color: STAMP });

  // The QR code, at the right, opening the verify link.
  const qr = qrcode(0, "M");
  qr.addData(facts.link);
  qr.make();
  const modules = qr.getModuleCount();
  const qrSize = BAND - 22;
  const cell = qrSize / modules;
  const qrX = media.x + width - left - qrSize;
  const qrY = floor + (BAND - 6 - qrSize) / 2;
  for (let row = 0; row < modules; row += 1) {
    for (let column = 0; column < modules; column += 1) {
      if (qr.isDark(row, column)) page.drawRectangle({ x: qrX + column * cell, y: qrY + (modules - 1 - row) * cell, width: cell + 0.05, height: cell + 0.05, color: INK });
    }
  }

  // The words, between the seal and the code, shrunk to fit.
  const textX = sealX + 42;
  const room = qrX - textX - 12;
  const fit = (text: string, size: number, face = font) => {
    let words = latin(text);
    if (face.widthOfTextAtSize(words, size) <= room) return words;
    while (words.length > 4 && face.widthOfTextAtSize(`${words}...`, size) > room) words = words.slice(0, -1);
    return `${words}...`;
  };
  const day = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric" }).format(new Date(facts.signedAt));
  page.drawText(fit(`Signed with Inkfast by ${facts.signer}, ${day}.`, 10, bold), { x: textX, y: floor + BAND - 26, size: 10, font: bold, color: INK });
  page.drawText(fit(`${facts.company}: ${facts.title}`, 8.5), { x: textX, y: floor + BAND - 41, size: 8.5, font, color: INK });
  page.drawText(fit(`Receipt ${facts.id.toUpperCase()}. Fingerprint ${facts.digest.slice(0, 8)} ${facts.digest.slice(8, 16)}.`, 8), { x: textX, y: floor + BAND - 55, size: 8, font, color: INK });
  page.drawText(fit(`Check it: ${facts.link.replace(/\?fp=.*$/, "")} or scan the code`, 8), { x: textX, y: floor + BAND - 69, size: 8, font, color: STAMP });
  // Only work whose tools carry their model's origin gets this line, so every other stamp looks as it always did.
  if (facts.models) page.drawText(fit(`Made with ${facts.models}.`, 7.5), { x: textX, y: floor + BAND - 82, size: 7.5, font, color: INK });

  // The receipt's id and fingerprint, in the document information "Check a file" reads.
  // pdf-lib keeps the information dictionary private in its types; it is the standard /Info of the file.
  const info = (doc as unknown as { getInfoDict(): PDFDict }).getInfoDict();
  info.set(PDFName.of("ReceiptsId"), PDFString.of(facts.id));
  info.set(PDFName.of("ReceiptsFingerprint"), PDFString.of(facts.digest));
  info.set(PDFName.of("ReceiptsVerify"), PDFString.of(facts.link));
  // Saved without object streams, so the document information stays readable as it is.
  return doc.save({ useObjectStreams: false });
}

/** Stamps a PDF for a signed receipt, and remembers the stamped copy's fingerprint so it can be checked later. */
export async function stampPdfFor(db: DatabaseSync, id: string, input: { name?: unknown; base64?: unknown }, link: string, company: string, by: string) {
  const receipt: Receipt | undefined = readReceipt(db, id);
  if (!receipt) throw new Refused(404, "There's no receipt with that id.");
  if (receipt.status !== "stamped" || !receipt.stamp || withdrawnAfterSigning(receipt)) throw new Refused(409, "Only signed work that still stands can be stamped onto a file.");
  // A test can be signed, to see how it works. It never travels, so it can't pass for a real approval.
  if (isTest(receipt)) throw new Refused(409, "A test receipt can't be stamped onto a file, an email or a badge. It isn't a real approval.");
  if (typeof input.base64 !== "string" || !input.base64) throw new Refused(422, "That file came through empty.");
  const bytes = Buffer.from(input.base64, "base64");
  if (bytes.length > MAX_PDF_BYTES) throw new Refused(422, "That PDF is bigger than 20 MB, so it wasn't stamped.");
  if (bytes.subarray(0, 5).toString("latin1") !== "%PDF-") throw new Refused(422, "That file isn't a PDF. Nothing was changed.");
  const signer = receipt.approved_by && !isGap(receipt.approved_by) ? receipt.approved_by : null;
  const stamped = await stampPdf(new Uint8Array(bytes), { id, title: receipt.work.title, company, signer: signer?.name ?? "a named person", signedAt: signer?.at ?? receipt.stamp.stamped_at, digest: receipt.stamp.digest, link, models: isGap(receipt.made_with) || !receipt.made_with.some(hasOrigin) ? undefined : receipt.made_with.map(originShort).join("; ") });
  const sha256 = createHash("sha256").update(stamped).digest("hex");
  const name = (typeof input.name === "string" ? input.name : "work.pdf").replace(/[^\w.\- ]+/g, "_").replace(/\.pdf$/i, "").slice(0, 100);
  logEvent(db, { receipt_id: id, at: nowOn(db), actor: by, type: "pdf_stamped", detail: { sha256, name: `${name}-stamped.pdf`, pages: (await PDFDocument.load(stamped)).getPageCount() } });
  return { base64: Buffer.from(stamped).toString("base64"), name: `${name}-stamped.pdf`, sha256 };
}

/** The fingerprints of every PDF stamped for a receipt. Hashes only: nothing about a file's contents. */
export function stampedCopies(db: DatabaseSync, id: string): string[] {
  const rows = db.prepare("SELECT detail FROM events WHERE receipt_id = ? AND type = 'pdf_stamped' ORDER BY seq").all(id) as { detail: string }[];
  return rows.map((row) => (JSON.parse(row.detail) as { sha256: string }).sha256);
}
