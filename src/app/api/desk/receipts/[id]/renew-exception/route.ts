import { renewException } from "@/engine/desk";
import { deskRoute } from "@/engine/guard";
import { deskContext } from "@/engine/view";

/** A new last day for an approved exception on signed work. It chains onto the seal and changes nothing that was signed. */
export const POST = deskRoute<{ id: string }>((body, { id }) => ({ addendum: renewException(deskContext().db, id, body) }));
