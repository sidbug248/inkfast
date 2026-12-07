import { backUpDesk } from "@/engine/backup.mjs";
import { deskRoute } from "@/engine/guard";

/** A safe copy of your desk, while it's running. Larkmoor isn't backed up, because it can be rebuilt. */
export const POST = deskRoute(() => backUpDesk());
