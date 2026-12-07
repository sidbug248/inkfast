import { restoreDesk } from "@/engine/backup.mjs";
import { deskDb } from "@/engine/datasets";
import { Refused, readAll, recheckAll } from "@/engine/desk";
import { withdrawnAfterSigning } from "@/lib/types";
import { deskRoute } from "@/engine/guard";

/** Puts your desk back as it was, after saving how it is now. Then rechecks every stamp, and names any withdrawal this undid. */
export const POST = deskRoute(async (body) => {
  const pulledBefore = readAll(deskDb()).filter(withdrawnAfterSigning);
  let restored;
  try {
    restored = await restoreDesk(String(body.name));
  } catch (error) {
    if (error instanceof Error && /^That /.test(error.message)) throw new Refused(422, error.message);
    throw error;
  }
  const now = readAll(deskDb());
  const undone = pulledBefore.filter((before) => now.some((receipt) => receipt.id === before.id && !withdrawnAfterSigning(receipt))).map((receipt) => receipt.work.title);
  return { ...restored, stamps: recheckAll(deskDb()), undone };
});
