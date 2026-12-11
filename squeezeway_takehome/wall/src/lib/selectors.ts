// Pure selectors over WallState. Owned by the lead (part of the contract).
// Use with zustand: useWall(selectBayIds) etc. Selectors that build new arrays or
// objects are wrapped with useShallow at the call site, or memoised here.

import type {
  Bay,
  BayCounts,
  BayId,
  FeedItem,
  SiteHealthSummary,
  TileHealth,
  VideoHealth,
  WallState,
  DetectorHealth,
} from "./contracts";

export const EMPTY_COUNTS: BayCounts = Object.freeze({
  counted: 0,
  voided: 0,
  relabeled: 0,
  pendingVerdicts: 0,
  shadowPours: 0,
  bySize: Object.freeze({ S: 0, M: 0, L: 0 }) as BayCounts["bySize"],
  lastPour: null,
}) as BayCounts;

/** Every bay in grid order, removed ones included. */
export function orderedBays(s: WallState): Bay[] {
  return Object.values(s.bays).sort((a, b) => a.order - b.order);
}

/** Ids in grid order. Use with useShallow. */
export const selectBayIds = (s: WallState): BayId[] => orderedBays(s).map((b) => b.id);
export const selectActiveBayIds = (s: WallState): BayId[] =>
  orderedBays(s)
    .filter((b) => b.lifecycle === "active")
    .map((b) => b.id);
export const selectRemovedBayIds = (s: WallState): BayId[] =>
  orderedBays(s)
    .filter((b) => b.lifecycle === "removed")
    .map((b) => b.id);

export const selectBay =
  (id: BayId) =>
  (s: WallState): Bay | undefined =>
    s.bays[id];
export const selectCounts =
  (id: BayId) =>
  (s: WallState): BayCounts =>
    s.counts[id] ?? EMPTY_COUNTS;
export const selectVideo =
  (id: BayId) =>
  (s: WallState): VideoHealth | undefined =>
    s.video[id];
export const selectDetector =
  (id: BayId) =>
  (s: WallState): DetectorHealth | undefined =>
    s.detector[id];
export const selectStream = (s: WallState) => s.stream;
export const selectClock = (s: WallState) => s.clock;

/** Newest first. Pass a bay to filter. Use with useShallow. */
export const selectFeed =
  (limit: number, bay?: BayId | null) =>
  (s: WallState): FeedItem[] => {
    const out: FeedItem[] = [];
    for (const item of s.feed) {
      if (bay && item.bay !== bay) continue;
      out.push(item);
      if (out.length >= limit) break;
    }
    return out;
  };

/** Video + detector + lifecycle, reduced to what a pill shows. Pure; the UI debounces on `since`. */
export function tileHealth(
  bay: Bay | undefined,
  video: VideoHealth | undefined,
  det: DetectorHealth | undefined,
): TileHealth {
  if (!bay) return { level: "idle", label: "Unknown", detail: null, since: 0 };
  if (bay.lifecycle === "removed") {
    return {
      level: "idle",
      label: "Removed",
      detail: bay.removedAt != null ? `Removed at ${bay.removedAt.toFixed(1)} s` : null,
      since: video?.since ?? 0,
    };
  }
  if (!video) return { level: "idle", label: "Connecting", detail: null, since: 0 };
  const since = video.since;
  switch (video.state) {
    case "live":
      if (det?.state === "silent")
        return {
          level: "warn",
          label: "No detections",
          detail: "Camera live, detector silent",
          since: Math.max(since, det.since),
        };
      if (det?.state === "late")
        return {
          level: "warn",
          label: "Detector late",
          detail: "Boxes are behind the video",
          since: Math.max(since, det.since),
        };
      return { level: "ok", label: "Live", detail: null, since };
    case "loading":
      return { level: "idle", label: "Connecting", detail: video.detail, since };
    case "buffering":
      return { level: "warn", label: "Buffering", detail: video.detail, since };
    case "behind":
      return {
        level: "warn",
        label: video.lagS != null ? `Behind ${video.lagS.toFixed(1)} s` : "Behind",
        detail: video.detail ?? "Camera uplink slower than its video",
        since,
      };
    case "unavailable":
      return { level: "bad", label: "Camera down", detail: video.detail ?? "Retrying", since };
    case "error":
      return { level: "bad", label: "Video error", detail: video.detail ?? "Retrying", since };
    case "gap":
      return {
        level: "idle",
        label: "No footage",
        detail:
          video.resumesAt != null
            ? `Resumes at ${video.resumesAt.toFixed(1)} s`
            : "Camera off for this period",
        since,
      };
    case "not_started":
      return {
        level: "idle",
        label: "Not started",
        detail: video.resumesAt != null ? `Starts at ${video.resumesAt.toFixed(1)} s` : null,
        since,
      };
    case "ended":
      return { level: "idle", label: "Ended", detail: "No more footage", since };
    case "removed":
      return { level: "idle", label: "Removed", detail: null, since };
  }
}

export const selectTileHealth =
  (id: BayId) =>
  (s: WallState): TileHealth =>
    tileHealth(s.bays[id], s.video[id], s.detector[id]);

export function selectSummary(s: WallState): SiteHealthSummary {
  let bays = 0,
    live = 0,
    troubled = 0,
    removed = 0,
    totalCups = 0;
  for (const b of Object.values(s.bays)) {
    totalCups += s.counts[b.id]?.counted ?? 0;
    if (b.lifecycle === "removed") {
      removed++;
      continue;
    }
    bays++;
    const h = tileHealth(b, s.video[b.id], s.detector[b.id]);
    if (h.level === "ok") live++;
    else if (h.level === "warn" || h.level === "bad") troubled++;
  }
  return {
    bays,
    live,
    troubled,
    removed,
    events: s.stream.status,
    clock: s.clock.status,
    totalCups,
  };
}

/** Settle table: one row per bay (removed included) + totals. Use with useShallow on rows. */
export function selectSettleRows(s: WallState): Array<{ bay: Bay; counts: BayCounts }> {
  return orderedBays(s).map((bay) => ({ bay, counts: s.counts[bay.id] ?? EMPTY_COUNTS }));
}
