import { createReceipt } from "@/engine/desk";
import { deskRoute } from "@/engine/guard";
import { deskContext } from "@/engine/view";

/** Saves new work. Policy decides its tier. Anything in the request that tries to is refused. */
export const POST = deskRoute((body) => ({ receipt: createReceipt(deskContext().db, body) }));
