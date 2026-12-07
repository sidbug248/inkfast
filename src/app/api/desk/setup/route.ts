import { changePerson, saveCompany, savePersonOnDesk, setPersonHere } from "@/engine/desk";
import { deskRoute } from "@/engine/guard";
import { deskContext } from "@/engine/view";

/** The company's name and time zone, and who's on the desk. */
export const POST = deskRoute((body) => {
  const { db } = deskContext();
  if (body.company) saveCompany(db, body.company);
  if (body.person) savePersonOnDesk(db, body.person);
  // A fixed name also lands on the open, unsigned work that names it. The screen says how much.
  const followed = body.change ? changePerson(db, body.change) : undefined;
  if (body.here) setPersonHere(db, body.here);
  return { ok: true, ...(followed ? { followed: followed.receipts } : {}) };
});
