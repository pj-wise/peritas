// Builds the live WallRuntime and wires the modules together:
// - every /manifest the clock fetches goes to the store, which adds and removes bays;
// - a new session (t0 changed) makes the event client wipe and backfill from since=-1;
// - clock status goes to the store, but only on change, never per frame;
// - the event client feeds the store (counts, feed, health) and the detection buffers.

import type { WallRuntime } from "./contracts";
import { siteUrl } from "./site";
import { createSiteClock } from "./clock/siteClock";
import { createWallStore } from "./store/wallStore";
import { createEventClient } from "./events/client";
import { createFrameBus } from "./video/frameBus";
import { createDetRegistry } from "./overlay/detBuffers";

/** One shared display delay for every bay. We started at 0.5 s, but at that delay healthy
 *  bays kept running dry at the camera's live edge and dropped a few frames out of step.
 *  At 1.0 s we measured nearly every sample within a frame of the others. */
export const DISPLAY_DELAY_S = 1.0;

/** DISPLAY_DELAY_S, or `?delay=<s>` (clamped to 0.2-3) for measuring sync at other delays. */
function displayDelay(): number {
  try {
    const q =
      typeof window !== "undefined"
        ? new URLSearchParams(window.location.search).get("delay")
        : null;
    const d = q != null ? Number(q) : NaN;
    if (Number.isFinite(d)) return Math.min(3, Math.max(0.2, d));
  } catch {}
  return DISPLAY_DELAY_S;
}

export interface LiveRuntime extends WallRuntime {
  start(): void;
  stop(): void;
}

export function createLiveRuntime(): LiveRuntime {
  const resolveUrl = siteUrl;
  const store = createWallStore();
  const clock = createSiteClock({ resolveUrl, delay: displayDelay() });
  const frames = createFrameBus();
  const dets = createDetRegistry();
  const events = createEventClient({ store, dets, resolveUrl, siteNow: () => clock.siteNow() });

  const offs: Array<() => void> = [];
  let running = false;

  return {
    store,
    clock,
    frames,
    dets,
    resolveUrl,
    fixture: false,
    start() {
      if (running) return;
      running = true;
      offs.push(
        clock.subscribe((snap) => store.getState().actions.setClock(snap)),
        clock.onManifest((m) => {
          try {
            store.getState().actions.applyManifest(m, clock.siteNow());
          } catch (e) {
            console.warn("[wall] manifest rejected", e);
          }
        }),
        clock.onSessionReset(() => events.resync()),
      );
      clock.start();
      events.start();
    },
    stop() {
      running = false;
      events.stop();
      clock.stop();
      for (const off of offs.splice(0)) off();
    },
  };
}
