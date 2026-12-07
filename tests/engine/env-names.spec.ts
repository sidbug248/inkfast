import { expect, test } from "@playwright/test";
import { envOf } from "../../src/lib/env.mjs";

// The product was called Receipts before it was Inkfast. Settings set up under the old name keep working.
test("a setting is read under its new name, and under its old name when the new one isn't set", () => {
  expect(envOf("DATA_DIR", { INKFAST_DATA_DIR: "new" })).toBe("new");
  expect(envOf("DATA_DIR", { RECEIPTS_DATA_DIR: "old" })).toBe("old");
  expect(envOf("DATA_DIR", { INKFAST_DATA_DIR: "new", RECEIPTS_DATA_DIR: "old" })).toBe("new");
  expect(envOf("DATA_DIR", {})).toBeUndefined();
  // An empty new name still counts as set, so it can turn an old setting off.
  expect(envOf("PUBLIC_DEMO", { INKFAST_PUBLIC_DEMO: "", RECEIPTS_PUBLIC_DEMO: "1" })).toBe("");
});
