// Types shared between the wall's modules.
//
// How data moves through the wall:
//   /manifest -> SiteClock (site time, display time) -> every BayVideo
//   /events   -> EventClient -> parse -> reducer -> WallStore (bays, counts, feed)
//                                  \-> DetBuffers (detections, kept out of React state)
//   BayVideo  -> PresentedFrameBus (the frame actually on screen) -> DetectionOverlay
//
// A few rules these types are built around:
// - Site time comes from the server (/manifest), never from Date.now().
// - Every bay uses the same display delay: displayT = siteNow - delay.
// - Detections are matched to the site time of the frame on screen, not to displayT.
// - Nothing assumes a particular recording: bay ids, sizes, fps, model input and the
//   primary model all come from /manifest and /events.

import type { DetBox, DetRecord, Segment, Manifest, StreamSpec } from "./types";

export type { DetBox, DetRecord, Segment, Manifest, StreamSpec };

export type BayId = string;
/** Seconds of site time (server clock minus t0). */
export type SiteTime = number;
/** Seconds of file (media) time inside a stream's webm. */
export type FileTime = number;
/** Monotonic browser time, ms (performance.now()). Only for durations and debouncing. */
export type MonoMs = number;

// Site clock

export type ClockStatus =
  | "init" // no manifest yet
  | "ok" // anchored, recent resync
  | "unreachable"; // resyncs failing; still ticking on the last anchor

export interface ClockSnapshot {
  status: ClockStatus;
  /** t0_ms of the current session. A change means a new session (sessionReset). */
  t0Ms: number | null;
  /** The shared display delay, seconds. Same for every bay. */
  delay: number;
  /** Round-trip of the best recent anchor, ms. */
  rttMs: number | null;
  /** When the last successful resync happened. */
  lastSyncAt: MonoMs | null;
  consecutiveFailures: number;
}

export interface SiteClock {
  /** Server site time now, seconds. NaN before the first anchor. */
  siteNow(): SiteTime;
  /** What the wall shows: siteNow() - delay. Computed once per animation frame by the master loop. */
  displayT(): SiteTime;
  readonly delay: number;
  snapshot(): ClockSnapshot;
  /** Called on every status change and on each resync (every few seconds), not per frame. */
  subscribe(cb: (s: ClockSnapshot) => void): () => void;
  /** Called once per animation frame with the frame's displayT. For video controllers. */
  onTick(cb: (displayT: SiteTime) => void): () => void;
  /** t0_ms changed, so the server started a new session. The store wipes and backfills again. */
  onSessionReset(cb: (t0Ms: number) => void): () => void;
  /** Every manifest the clock fetched (it polls /manifest). The store diffs bays from it. */
  onManifest(cb: (m: Manifest) => void): () => void;
  start(): void;
  stop(): void;
}

// Bays

export type BayLifecycle = "active" | "removed";

export interface Bay {
  id: BayId;
  /** From the manifest, never built from the id. */
  url: string;
  width: number;
  height: number;
  /** Nominal. Do not use for timing. */
  fps: number;
  segments: Segment[];
  lifecycle: BayLifecycle;
  /** Order in the grid: manifest order, then added bays appended. Never reshuffled. */
  order: number;
  /** Site time it was added while the wall was open (stream_added or manifest diff). */
  addedAt: SiteTime | null;
  /** Site time it was removed. Its count stays (the host is paid on it). */
  removedAt: SiteTime | null;
}

// Video

export type VideoState =
  | "loading" // fetching headers / first seek
  | "live" // presenting frames at displayT (within tolerance)
  | "buffering" // right position, waiting for bytes (live edge or a short stall)
  | "behind" // cannot hold real time (slow uplink); see lagS
  | "unavailable" // camera answered 503; retrying
  | "gap" // displayT falls between segments: no footage exists for this time
  | "not_started" // displayT is before the first segment
  | "ended" // displayT is after the last segment
  | "error" // unexpected media error; retrying
  | "removed"; // bay left the manifest

export interface VideoHealth {
  state: VideoState;
  /** When this state was entered. The UI debounces on it. */
  since: MonoMs;
  /** For "behind": how far the shown frame trails displayT, seconds. */
  lagS: number | null;
  /** For "unavailable"/"error": when the next retry happens. */
  retryAt: MonoMs | null;
  /** For "gap"/"not_started": site time footage resumes, if known. */
  resumesAt: SiteTime | null;
  /** Short human detail for the desk view ("HTTP 503, retry in 2 s"). */
  detail: string | null;
}

/** The frame actually on screen, from requestVideoFrameCallback. */
export interface PresentedFrame {
  bay: BayId;
  /** Site time of the presented frame (fileToSite(mediaTime)). */
  siteT: SiteTime;
  mediaTime: FileTime;
  presentedAt: MonoMs;
}

export interface PresentedFrameBus {
  publish(frame: PresentedFrame): void;
  /** Called on every presented frame of that bay. */
  subscribe(bay: BayId, cb: (frame: PresentedFrame) => void): () => void;
  latest(bay: BayId): PresentedFrame | null;
  clear(bay: BayId): void;
}

// Detections

/** A validated det record plus when it arrived. The parser normalises the shadow
 *  schema (objects[]: label/score/track_id/box_xyxy) into DetBox, so both look the same here. */
export interface Det {
  bay: BayId;
  model: string;
  t: SiteTime;
  frameIdx: number;
  boxes: DetBox[];
  seq: number;
  arrivedAt: MonoMs;
}

export type DetectorState =
  | "ok"
  | "late" // there's footage at displayT, but the newest primary det is more than ~1 s older
  | "silent" // footage plays but no detections at all for a long while
  | "unknown"; // no footage, so nothing to judge

export interface DetectorHealth {
  state: DetectorState;
  since: MonoMs;
  /** Site time of the newest det seen for this bay (primary model). */
  lastDetT: SiteTime | null;
}

/** Per-bay buffer of detections, sorted by t. Overlay owns it; the event client feeds it. */
export interface DetBuffer {
  /** Inserts in t order, since dets arrive out of order. The same seq twice is a no-op.
   *  If a det has the same (model, t) as one already buffered, the later arrival replaces
   *  it: junk records tend to land just before the genuine det for that frame. */
  insert(det: Det): void;
  /** The det for one model closest to t, at most tol away; null if there isn't one. */
  match(t: SiteTime, tol: number, model: string): Det | null;
  /** Drops dets older than t. */
  pruneBefore(t: SiteTime): void;
  newestT(model: string): SiteTime | null;
  /** All buffered dets of one model, sorted by t. */
  list(model: string): readonly Det[];
  /** Models seen on this bay. */
  models(): string[];
  readonly size: number;
}

export interface DetBufferRegistry {
  /** Routes by det.bay; creates the buffer on first use (a det can precede stream_added). */
  feed(det: Det): void;
  get(bay: BayId): DetBuffer;
  /** Dets that arrived after their frame was already on screen (evidence for the delay). */
  lateCount(bay: BayId): number;
  /** The overlay reports each presented frame's site time here; lateCount is based on it. */
  notePresented(bay: BayId, siteT: SiteTime): void;
  clearAll(): void;
}

// Pours, verdicts, counts

export type PourSize = "S" | "M" | "L";
export type VerdictStatus = "ok" | "void" | "relabel";

export interface Pour {
  id: string;
  bay: BayId;
  model: string;
  tStart: SiteTime;
  tEnd: SiteTime;
  /** Size as reported by the detector. */
  size: PourSize;
  seq: number;
}

export interface Verdict {
  pour: string;
  status: VerdictStatus;
  decidedAt: SiteTime;
  reason: string | null;
  size: PourSize | null;
  seq: number;
}

export interface BayCounts {
  /** The cup count: primary-model pours whose effective verdict is not void. */
  counted: number;
  /** Primary-model pours whose effective verdict is void. */
  voided: number;
  /** Counted pours whose effective verdict is relabel. */
  relabeled: number;
  /** Counted pours with no verdict yet. */
  pendingVerdicts: number;
  /** Pours from non-primary models (never counted). */
  shadowPours: number;
  /** Counted pours by effective size (relabelled size wins). */
  bySize: Record<PourSize, number>;
  /** The most recent counted pour, for the tile footer. */
  lastPour: { id: string; tEnd: SiteTime; size: PourSize } | null;
}

// Feed

interface FeedBase {
  /** Stable React key. */
  key: string;
  seq: number | null;
  bay: BayId | null;
  /** Site time the thing happened (t_end, decided_at, removal time, ...). */
  siteT: SiteTime;
}

export type FeedItem =
  | (FeedBase & { kind: "pour"; pourId: string; size: PourSize; model: string; primary: boolean })
  | (FeedBase & {
      kind: "verdict";
      pourId: string;
      status: VerdictStatus;
      reason: string | null;
      /** For relabel: the size before and after. */
      fromSize: PourSize | null;
      toSize: PourSize | null;
      /** The desk reversed an earlier decision on this pour. */
      changedMind: boolean;
      /** It arrived, but an already-known verdict was decided later, so this one doesn't change the count. */
      superseded: boolean;
    })
  | (FeedBase & { kind: "stream_added" })
  | (FeedBase & { kind: "stream_removed" })
  | (FeedBase & { kind: "camera"; state: VideoState; detail: string | null });

// Event stream health

export type StreamStatus = "connecting" | "backfilling" | "live" | "reconnecting" | "down";

export interface BadRecord {
  seq: number | null;
  reason: string;
  /** First ~120 chars of the raw data. */
  raw: string;
}

export interface StreamHealth {
  status: StreamStatus;
  since: MonoMs;
  lastSeq: number;
  lastMessageAt: MonoMs | null;
  /** Records dropped as malformed (unparseable or failed validation). */
  malformed: number;
  /** Well-formed records of a type we don't know. Ignored. */
  unknownType: number;
  /** Individual boxes clamped/dropped from otherwise good det records. */
  droppedBoxes: number;
  /** Malformed records we can pin on a bay. Shown quietly in that bay's detail, not as an alert. */
  malformedByBay: Record<BayId, number>;
  /** Most recent bad records, newest first, capped (~20). */
  recentBad: BadRecord[];
  reconnects: number;
}

// The store

export interface WallState {
  site: string | null;
  /** From /manifest; null until the first manifest. */
  modelInput: Manifest["model_input"] | null;
  /** Primary model id (from manifest defaults if declared, else "v1"). */
  primaryModel: string;
  clock: ClockSnapshot;
  stream: StreamHealth;
  /** Keyed by id. Iterate in `order`. Removed bays stay. */
  bays: Record<BayId, Bay>;
  counts: Record<BayId, BayCounts>;
  video: Record<BayId, VideoHealth>;
  detector: Record<BayId, DetectorHealth>;
  /** Newest first, capped (~200). */
  feed: FeedItem[];
  actions: WallActions;
}

export interface WallActions {
  // clock (written by lib/clock)
  setClock(s: ClockSnapshot): void;
  // manifest (written by integration from clock.onManifest; the store diffs bays)
  applyManifest(m: Manifest, siteNow: SiteTime): void;
  // events (written by lib/events, batched once per animation frame)
  applyBatch(patch: Partial<Pick<WallState, "bays" | "counts" | "feed" | "stream">>): void;
  setStream(s: StreamHealth): void;
  // video and detector health (written by lib/video and lib/overlay)
  setVideoHealth(bay: BayId, h: VideoHealth): void;
  setDetectorHealth(bay: BayId, h: DetectorHealth): void;
  /** New session (t0 changed): wipe everything but the action table. */
  reset(): void;
}

/** zustand's vanilla StoreApi shape, so `useStore(api, selector)` works on it. */
export interface WallStoreApi {
  getState(): WallState;
  setState(partial: Partial<WallState> | ((s: WallState) => Partial<WallState>)): void;
  subscribe(listener: (s: WallState, prev: WallState) => void): () => void;
  getInitialState(): WallState;
}

// Derived health for the UI

export type HealthLevel = "ok" | "warn" | "bad" | "idle";

export interface TileHealth {
  level: HealthLevel;
  /** One or two words, readable from 3 m: "Live", "Behind 4.2 s", "Camera down". */
  label: string;
  detail: string | null;
  /** When the underlying state began. The UI waits until warn/bad has held for 1 s before showing it. */
  since: MonoMs;
}

export interface SiteHealthSummary {
  bays: number;
  live: number;
  troubled: number;
  removed: number;
  events: StreamStatus;
  clock: ClockStatus;
  /** Sum of counted over every bay, removed included. */
  totalCups: number;
}

// Runtime handed to the React tree

/** Everything the components need, in one context. Fixtures provide a fake one. */
export interface WallRuntime {
  store: WallStoreApi;
  clock: SiteClock;
  frames: PresentedFrameBus;
  dets: DetBufferRegistry;
  /** Resolves a manifest url against the site API base (dev vs built). */
  resolveUrl(path: string): string;
  /** True for fixtures: BayVideo renders a placeholder instead of a <video>. */
  fixture: boolean;
}
