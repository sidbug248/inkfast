import { deskDb } from "@/engine/datasets";
import { Refused } from "@/engine/desk";
import { deskRoute } from "@/engine/guard";
import { setSetting } from "@/engine/records";

/** Which desk the screens show: yours, or Larkmoor. Changes nothing on either one. */
export const POST = deskRoute((body) => {
  if (body.viewing !== "desk" && body.viewing !== "demo") throw new Refused(422, "Pick your desk or the sample.");
  setSetting(deskDb(), "viewing", body.viewing);
  return { ok: true };
});
