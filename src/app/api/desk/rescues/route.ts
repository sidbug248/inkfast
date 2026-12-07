import { deskRoute } from "@/engine/guard";
import { bringInPilot } from "@/engine/rescue";
import { deskContext } from "@/engine/view";

/** Brings a stalled pilot in: reads it again here, then keeps the rescue and its rebuilt receipts in one go. */
export const POST = deskRoute((body) => {
  const { db, dataset } = deskContext();
  const rescue = bringInPilot(db, dataset, body);
  return { rescue: { id: rescue.id, receipts: rescue.receipts } };
});
