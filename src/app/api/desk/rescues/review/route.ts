import { deskRoute } from "@/engine/guard";
import { reviewOnDesk } from "@/engine/rescue";
import { deskContext } from "@/engine/view";

/** Reads what a stalled pilot left behind and says what it found. Nothing is kept. */
export const POST = deskRoute((body) => {
  const { db, dataset } = deskContext();
  return reviewOnDesk(db, dataset, body);
});
