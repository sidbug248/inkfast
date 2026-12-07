import { editReceipt } from "@/engine/desk";
import { deskRoute } from "@/engine/guard";
import { deskContext } from "@/engine/view";

/** Changes open work. A kind can raise the tier and never lower it. */
export const POST = deskRoute<{ id: string }>((body, { id }) => ({ receipt: editReceipt(deskContext().db, id, body.draft, Number(body.version)) }));
