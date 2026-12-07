import { stampReceipt } from "@/engine/desk";
import { deskRoute } from "@/engine/guard";
import { deskContext } from "@/engine/view";

/** Approves and seals. Everything is decided on the server, whatever the screen showed. */
export const POST = deskRoute<{ id: string }>((body, { id }) => ({ receipt: stampReceipt(deskContext().db, id, body) }));
