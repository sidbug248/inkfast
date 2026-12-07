import { deskRoute } from "@/engine/guard";
import { startRescue } from "@/engine/rescue";
import { deskContext } from "@/engine/view";

/** Starts the rescue: week 1 starts today, and every week goes to the lead. */
export const POST = deskRoute<{ id: string }>((body, { id }) => {
  const { db, dataset, company } = deskContext();
  startRescue(db, dataset, id, body, company.time_zone);
  return { ok: true };
});
