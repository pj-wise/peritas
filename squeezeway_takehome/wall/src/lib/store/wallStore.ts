// The wall store (zustand vanilla). Components subscribe with narrow selectors
// (lib/selectors.ts); lib/events writes counts/feed/stream once per animation frame;
// lib/clock and lib/video write their health. Detections never live here.

import { createStore } from "zustand/vanilla";
import type {
  Bay,
  BayId,
  ClockSnapshot,
  Manifest,
  StreamHealth,
  WallState,
  WallStoreApi,
} from "../contracts";
import { validateStreamSpec } from "../events/parse";
import { primaryFromDefaults, removeBay, renumberManifestFirst, upsertBay } from "./bays";

export const INITIAL_CLOCK: ClockSnapshot = {
  status: "init",
  t0Ms: null,
  delay: 0,
  rttMs: null,
  lastSyncAt: null,
  consecutiveFailures: 0,
};

const now = () => (typeof performance !== "undefined" ? performance.now() : Date.now());

export function initialStreamHealth(): StreamHealth {
  return {
    status: "connecting",
    since: now(),
    lastSeq: -1,
    lastMessageAt: null,
    malformed: 0,
    unknownType: 0,
    droppedBoxes: 0,
    malformedByBay: {},
    recentBad: [],
    reconnects: 0,
  };
}

type Data = Omit<WallState, "actions">;

function initialData(): Data {
  return {
    site: null,
    modelInput: null,
    primaryModel: "v1",
    clock: INITIAL_CLOCK,
    stream: initialStreamHealth(),
    bays: {},
    counts: {},
    video: {},
    detector: {},
    feed: [],
  };
}

export function createWallStore(): WallStoreApi {
  // Ids in the previous /manifest. The diff is against the previous manifest, not the
  // store, so a bay removed by a stream_removed record is not revived by a manifest
  // that still lists it (D-101).
  let prevManifestIds: Set<BayId> | null = null;
  let lastManifest: Manifest | null = null;
  let lastPrimaryLogged: string | null = null;

  const store = createStore<WallState>()((set, get) => {
    function applyManifest(m: Manifest, siteNow: number) {
      if (!m || typeof m !== "object" || !Array.isArray(m.streams)) {
        console.warn("[wall] manifest without streams ignored");
        return;
      }
      const first = prevManifestIds === null;
      const at = first ? null : Number.isFinite(siteNow) ? siteNow : null;
      let bays: Record<BayId, Bay> = get().bays;
      const ids = new Set<BayId>();
      for (const raw of m.streams) {
        const spec = validateStreamSpec(raw);
        if (typeof spec === "string") {
          console.warn(`[wall] manifest stream ignored: ${spec}`);
          continue;
        }
        if (ids.has(spec.id)) continue;
        ids.add(spec.id);
        const known = bays[spec.id];
        // Revive a removed bay only if the manifest newly lists it.
        if (known?.lifecycle === "removed" && prevManifestIds?.has(spec.id)) continue;
        bays = upsertBay(
          bays,
          spec,
          known && known.lifecycle === "active" ? known.addedAt : at,
        ).bays;
      }
      if (prevManifestIds) {
        for (const id of prevManifestIds) if (!ids.has(id)) bays = removeBay(bays, id, at).bays;
      }
      if (first) bays = renumberManifestFirst(bays, [...ids]);
      prevManifestIds = ids;
      lastManifest = m;

      const primary = primaryFromDefaults(m.defaults);
      if (primary.model !== lastPrimaryLogged) {
        console.info(`[wall] primary model "${primary.model}" (from ${primary.from})`);
        lastPrimaryLogged = primary.model;
      }
      const mi = m.model_input;
      const modelInput =
        mi &&
        Number.isFinite(mi.width) &&
        mi.width > 0 &&
        Number.isFinite(mi.height) &&
        mi.height > 0
          ? mi
          : get().modelInput;
      set({
        bays,
        site: typeof m.site === "string" ? m.site : get().site,
        modelInput,
        primaryModel: primary.model,
      });
    }

    return {
      ...initialData(),
      actions: {
        setClock: (clock) => set({ clock }),
        applyManifest: (m, siteNow) => {
          try {
            applyManifest(m, siteNow);
          } catch (e) {
            console.warn("[wall] manifest rejected", e);
          }
        },
        applyBatch: (patch) => set(patch),
        setStream: (stream) => set({ stream }),
        setVideoHealth: (bay, h) => set((s) => ({ video: { ...s.video, [bay]: h } })),
        setDetectorHealth: (bay, h) => set((s) => ({ detector: { ...s.detector, [bay]: h } })),
        reset: () => {
          // New session: wipe everything. The site's bays are still the last manifest's,
          // so re-apply it as a first manifest (no addedAt) rather than show an empty
          // wall until the next poll (D-102).
          const m = lastManifest;
          prevManifestIds = null;
          lastManifest = null;
          set(initialData());
          if (m) applyManifest(m, NaN);
        },
      },
    };
  });
  return store as unknown as WallStoreApi;
}
