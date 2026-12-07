import { markNextStep } from "@/engine/desk";
import { deskRoute } from "@/engine/guard";
import { deskContext } from "@/engine/view";

/** Marks a signed receipt's next step done, or undoes that. It chains onto the seal and changes nothing that was signed. */
export const POST = deskRoute<{ id: string }>((body, { id }) => ({ addendum: markNextStep(deskContext().db, id, body) }));
