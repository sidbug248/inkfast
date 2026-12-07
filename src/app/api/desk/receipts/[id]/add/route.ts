import { addAfterSigning } from "@/engine/desk";
import { deskRoute } from "@/engine/guard";
import { deskContext } from "@/engine/view";

/** An outcome, part of a cost or an update, added after signing. It chains onto the seal and changes nothing that was signed. */
export const POST = deskRoute<{ id: string }>((body, { id }) => ({ addendum: addAfterSigning(deskContext().db, id, body) }));
