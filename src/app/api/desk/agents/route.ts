import { setAgentEnabled } from "@/engine/agents";
import { deskDb } from "@/engine/datasets";
import { deskRoute } from "@/engine/guard";

/** Turns an AI agent's filing on or off, from Setup. Always the real desk: agents never file on Larkmoor. */
export const POST = deskRoute((body) => {
  setAgentEnabled(deskDb(), body);
  return { ok: true };
});
