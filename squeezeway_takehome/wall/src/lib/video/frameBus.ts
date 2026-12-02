// The frame actually on screen per bay, published by BayVideo from requestVideoFrameCallback
// and read by the overlay. Plain callbacks, never React state.

import type { BayId, PresentedFrame, PresentedFrameBus } from "../contracts";

export function createFrameBus(): PresentedFrameBus {
  const latest = new Map<BayId, PresentedFrame>();
  const subs = new Map<BayId, Set<(f: PresentedFrame) => void>>();
  return {
    publish(frame) {
      latest.set(frame.bay, frame);
      const set = subs.get(frame.bay);
      if (!set) return;
      for (const cb of set) {
        try {
          cb(frame);
        } catch (e) {
          console.warn("[frames] subscriber threw", e);
        }
      }
    },
    subscribe(bay, cb) {
      let set = subs.get(bay);
      if (!set) subs.set(bay, (set = new Set()));
      set.add(cb);
      return () => {
        set!.delete(cb);
      };
    },
    latest: (bay) => latest.get(bay) ?? null,
    clear: (bay) => void latest.delete(bay),
  };
}
