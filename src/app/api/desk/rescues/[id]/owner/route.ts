import { deskRoute } from "@/engine/guard";
import { setWeekOwner } from "@/engine/rescue";
import { deskContext } from "@/engine/view";

/** Gives one week of the rescue to someone else on the desk. */
export const POST = deskRoute<{ id: string }>((body, { id }) => {
  const { db, dataset } = deskContext();
  setWeekOwner(db, dataset, id, body);
  return { ok: true };
});
