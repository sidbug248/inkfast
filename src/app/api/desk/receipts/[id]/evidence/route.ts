import { attachEvidence } from "@/engine/desk";
import { deskRoute } from "@/engine/guard";
import { deskContext } from "@/engine/view";

/** Attaches evidence to a check on open work, by a person on the desk. */
export const POST = deskRoute<{ id: string }>((body, { id }) => ({ receipt: attachEvidence(deskContext().db, id, body) }));
