"use client";

// Which menu tab a page belongs to when its address alone can't say. A go or no-go has an ordinary receipt
// address, but it belongs to its rescue. The page says so while it's open; the frame reads it.
import { useSyncExternalStore } from "react";

type Mark = { path: string; rescue: boolean } | null;
let mark: Mark = null;
const listeners = new Set<() => void>();

export function setNavMark(next: Mark) {
  mark = next;
  for (const listener of listeners) listener();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export const useNavMark = () => useSyncExternalStore(subscribe, () => mark, () => null);
