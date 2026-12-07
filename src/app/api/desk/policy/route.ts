import { choosePolicy } from "@/engine/desk";
import { deskRoute } from "@/engine/guard";
import { deskContext } from "@/engine/view";

export const POST = deskRoute((body) => {
  choosePolicy(deskContext().db, body.policy);
  return { ok: true };
});
