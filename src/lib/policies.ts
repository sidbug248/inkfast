import policiesJson from "@data/policies.json";
import type { Preset } from "./types";

// The three presets. Nothing private lives here, so screens can read them directly.
export const presets = policiesJson.presets as unknown as Preset[];
export const kinds = policiesJson.kinds;
/** The decision at the end of a rescue. Every preset rates it high risk, so a named approver always signs it. */
export const DECISION_KIND = "go_no_go";
/** The kinds someone can pick for their own work. A go or no-go is only ever written from its rescue, so it isn't offered. */
export const pickableKinds = kinds.filter((kind) => kind.id !== DECISION_KIND);
/** Work filed only to try Inkfast or test a connection. Low risk everywhere, labelled everywhere, and kept out of real records. */
export const TEST_KIND = "test";
export const isTest = (receipt: { work: { kind: string } }) => receipt.work.kind === TEST_KIND;
/** A stalled pilot's log is real work, so its kind words are never matched to Test. */
export const rescueKinds = pickableKinds.filter((kind) => kind.id !== TEST_KIND);
export const presetById = (id: string) => presets.find((p) => p.id === id) ?? presets[1];
