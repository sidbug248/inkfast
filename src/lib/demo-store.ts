"use client";

// What belongs to this browser alone: preferences and a few small memories of what it has seen.
// Receipts, approvals and the policy live on the server. Nothing here can sign anything.
import { useSyncExternalStore } from "react";
import { clearPrinted } from "./print-once";
export type HomeView = "rail" | "list";

export type DemoState = {
  sound: boolean;
  haptics: boolean;
  /** Plain language, once someone has chosen. Until then the desk starts with it on, and a verify page with it off. */
  plain: boolean | null;
  shortcuts: boolean;
  /** Home as the ticket rail and spike, or as one long list. */
  view: HomeView;
  /** The receipt stamped most recently and not yet seen landing on Home's spike. */
  lastStamped: string | null;
  /** The stalled pilot has been smoothed out and its fixes taped on. */
  rescued: boolean;
  /** The last person picked in a "who is doing this" box on this computer. Only a starting point: every box can still be changed. */
  who: string | null;
  /** Home shows only what's waiting on that person. Off until someone turns it on. */
  mine: boolean;
};

const KEY = "receipts-demo-v1";

const DEFAULTS: DemoState = {
  // Sound and vibration are off until someone turns them on.
  sound: false,
  haptics: false,
  // Not chosen yet. The desk reads that as on, so someone new gets plain words first. A browser that has
  // already chosen keeps its choice, on the desk and on verify pages alike.
  plain: null,
  shortcuts: true,
  view: "rail",
  lastStamped: null,
  rescued: false,
  who: null,
  mine: false,
};

let state: DemoState = DEFAULTS;
let loaded = false;
const listeners = new Set<() => void>();

function load() {
  if (loaded || typeof window === "undefined") return;
  loaded = true;
  try {
    const raw = window.localStorage.getItem(KEY);
    if (raw) state = { ...DEFAULTS, ...JSON.parse(raw) };
  } catch {
    state = DEFAULTS;
  }
}

function save() {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    // Private windows can refuse storage. The desk still works for this visit.
  }
}

function set(next: Partial<DemoState>) {
  state = { ...state, ...next };
  save();
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

const getSnapshot = () => {
  load();
  return state;
};
const getServerSnapshot = () => DEFAULTS;

export const useDemo = () => useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);

export const demo = {
  /** This browser just stamped a receipt, so Home can show it landing on the spike. */
  noteStamped(id: string) {
    load();
    set({ lastStamped: id });
  },
  /** Home has shown the stamped ticket landing on the spike. */
  clearStamped() {
    load();
    if (state.lastStamped) set({ lastStamped: null });
  },
  setView(view: HomeView) {
    load();
    set({ view });
  },
  setWho(who: string) {
    load();
    set({ who });
  },
  setMine(mine: boolean) {
    load();
    set({ mine });
  },
  setRescued(rescued: boolean) {
    load();
    set({ rescued });
  },
  setPref(key: "sound" | "haptics" | "plain" | "shortcuts", value: boolean) {
    load();
    set({ [key]: value });
  },
  reset() {
    load();
    clearPrinted();
    set({ lastStamped: null, rescued: false });
  },
};
