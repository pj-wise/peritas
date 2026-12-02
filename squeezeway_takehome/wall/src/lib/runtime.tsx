"use client";

// React access to the WallRuntime (store, clock, frame bus, det buffers).
// The page wraps the wall in <WallRuntimeProvider value={runtime}>: the real runtime
// from lib/boot, or a fixture runtime from lib/fixtures while building UI.

import { createContext, useContext } from "react";
import { useStore } from "zustand";
import type { WallRuntime, WallState } from "./contracts";

const Ctx = createContext<WallRuntime | null>(null);

export const WallRuntimeProvider = Ctx.Provider;

export function useRuntime(): WallRuntime {
  const rt = useContext(Ctx);
  if (!rt) throw new Error("useRuntime outside <WallRuntimeProvider>");
  return rt;
}

/** Subscribe to a slice of the wall store. Wrap selectors that return new arrays/objects in useShallow. */
export function useWall<T>(selector: (s: WallState) => T): T {
  const { store } = useRuntime();
  // WallStoreApi is zustand's StoreApi shape.
  return useStore(store as Parameters<typeof useStore>[0], selector as never) as T;
}
