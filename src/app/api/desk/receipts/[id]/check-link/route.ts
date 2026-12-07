import { deskRoute } from "@/engine/guard";
import { checkLink } from "@/engine/sources";
import { deskContext } from "@/engine/view";

/** "Check this link now": goes online once, because a person pressed the button. Never on its own. */
export const POST = deskRoute<{ id: string }>(async (body, { id }) => {
  const by = typeof body.by === "string" && body.by.trim() ? body.by.trim().slice(0, 120) : null;
  return checkLink(deskContext().db, id, body.source, by ?? "Someone at the desk");
});
