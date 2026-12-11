// A WallRuntime backed by a static scenario. No network. BayVideo sees
// runtime.fixture === true and renders a placeholder instead of a <video>.
//
//   const rt = createFixtureRuntime("one-503");
//   <WallRuntimeProvider value={rt}>...</WallRuntimeProvider>
//
// Pick a scenario in the browser with ?fixture=<name> (see SCENARIOS).

import { createStore } from "zustand/vanilla";
import type {
  ClockSnapshot,
  DetBuffer,
  DetBufferRegistry,
  PresentedFrame,
  PresentedFrameBus,
  SiteClock,
  WallRuntime,
  WallState,
  WallStoreApi,
} from "../contracts";
import { FIXTURE_NOW, scenario, type ScenarioName } from "./scenarios";

function fixtureStore(name: ScenarioName): WallStoreApi {
  const initial = scenario(name);
  return createStore<WallState>()((set) => ({
    ...initial,
    actions: {
      setClock: (clock) => set({ clock }),
      applyManifest: () => {},
      applyBatch: (patch) => set(patch),
      setStream: (stream) => set({ stream }),
      setVideoHealth: (bay, h) => set((s) => ({ video: { ...s.video, [bay]: h } })),
      setDetectorHealth: (bay, h) => set((s) => ({ detector: { ...s.detector, [bay]: h } })),
      reset: () => set({ ...scenario(name) }),
    },
  })) as unknown as WallStoreApi;
}

function fixtureClock(snap: ClockSnapshot): SiteClock {
  const start = typeof performance !== "undefined" ? performance.now() : 0;
  const siteNow = () =>
    FIXTURE_NOW + ((typeof performance !== "undefined" ? performance.now() : 0) - start) / 1000;
  const noop = () => () => {};
  return {
    siteNow,
    displayT: () => siteNow() - snap.delay,
    delay: snap.delay,
    snapshot: () => snap,
    subscribe: noop,
    onTick: noop,
    onSessionReset: noop,
    onManifest: noop,
    start: () => {},
    stop: () => {},
  };
}

function fixtureFrames(): PresentedFrameBus {
  const latest = new Map<string, PresentedFrame>();
  return {
    publish: (f) => void latest.set(f.bay, f),
    subscribe: () => () => {},
    latest: (bay) => latest.get(bay) ?? null,
    clear: (bay) => void latest.delete(bay),
  };
}

function fixtureDets(): DetBufferRegistry {
  const empty: DetBuffer = {
    insert: () => {},
    match: () => null,
    pruneBefore: () => {},
    newestT: () => null,
    list: () => [],
    models: () => [],
    size: 0,
  };
  return {
    feed: () => {},
    get: () => empty,
    lateCount: () => 0,
    notePresented: () => {},
    clearAll: () => {},
  };
}

export function createFixtureRuntime(name: ScenarioName): WallRuntime {
  const store = fixtureStore(name);
  return {
    store,
    clock: fixtureClock(store.getState().clock),
    frames: fixtureFrames(),
    dets: fixtureDets(),
    resolveUrl: (p) => p,
    fixture: true,
  };
}

export { SCENARIOS, FIXTURE_NOW, scenario, type ScenarioName } from "./scenarios";
