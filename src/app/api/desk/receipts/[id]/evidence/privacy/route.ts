import { setEvidencePrivacy } from "@/engine/desk";
import { deskRoute } from "@/engine/guard";
import { deskContext } from "@/engine/view";

/** Shows a piece of evidence on the verify link, or makes it private again, by the person who attached it. Open work only. */
export const POST = deskRoute<{ id: string }>((body, { id }) => ({ receipt: setEvidencePrivacy(deskContext().db, id, body) }));
