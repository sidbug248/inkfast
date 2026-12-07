import { withdrawReceipt } from "@/engine/desk";
import { deskRoute } from "@/engine/guard";
import { deskContext } from "@/engine/view";

/** Takes work back, with a reason. For signed work, that's one more record chained onto the seal. */
export const POST = deskRoute<{ id: string }>((body, { id }) => ({ receipt: withdrawReceipt(deskContext().db, id, body as { reason?: string; by?: string }) }));
