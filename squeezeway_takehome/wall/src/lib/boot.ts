// Builds the live WallRuntime from the modules and wires them together. Owned by the lead.
//
//   clock ──onManifest──► store.applyManifest (bays added/removed)
//   clock ──onSessionReset──► events.resync() (wipe + backfill from since=-1)
//   clock ──subscribe──► store.setClock (status only; never per frame)
//   events ──► store (counts, feed, health) and dets (ring buffers)

import type { WallRuntime } from "./contracts";
import { siteUrl } from "./site";
import { createSiteClock } from "./clock/siteClock";
import { createWallStore } from "./store/wallStore";
import { createEventClient } from "./events/client";
import { createFrameBus } from "./video/frameBus";
import { createDetRegistry } from "./overlay/detBuffers";

/** One shared display delay for every bay (D-001, raised to 1.0 s by D-205: measured sync). */
export const DISPLAY_DELAY_S = 1.0;

/** DISPLAY_DELAY_S, or `?delay=<s>` (clamped 0.2–3) for measuring sync at other delays. */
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
