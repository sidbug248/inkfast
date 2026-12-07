import { deskRoute } from "@/engine/guard";
import { setRescueAside } from "@/engine/rescue";
import { deskContext } from "@/engine/view";

/** Sets a rescue aside, with a reason. Nothing is deleted. */
export const POST = deskRoute<{ id: string }>((body, { id }) => {
  const { db, dataset } = deskContext();
  setRescueAside(db, dataset, id, body);
  return { ok: true };
});
