import { resetDemo } from "@/engine/datasets";
import { deskRoute } from "@/engine/guard";

/** Puts Larkmoor back as it started. Your own desk is a separate file and isn't touched. */
export const POST = deskRoute(() => {
  resetDemo();
  return { ok: true };
});
