import { storeFile } from "@/engine/desk";
import { deskRoute } from "@/engine/guard";
import { deskContext } from "@/engine/view";

/** Keeps a dropped file on the desk. It's never served to a verify link. */
export const POST = deskRoute((body) => ({ file: storeFile(deskContext().db, body) }));
