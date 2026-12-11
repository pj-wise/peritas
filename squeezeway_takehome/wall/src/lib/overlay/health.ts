// Detector health per bay, so the operator can tell "no boxes because the detector is
// behind" from "no cup". Pure. The overlay evaluates it on a timer rather than per frame,
// because frame callbacks stop when there's no footage, and writes the store only when the
// state changes.

import type { DetectorState, Segment, SiteTime, VideoState } from "../contracts";

/** Newest primary det more than this far behind the presented frame means "late". */
export const DET_LATE_S = 1.0;
/** ...and more than this far behind (or none since the footage segment began), "silent". */
export const DET_SILENT_S = 5.0;
/** How often the overlay re-evaluates detector health, ms. */
export const HEALTH_INTERVAL_MS = 500;

/** Video states in which footage is on screen (or about to be) at the presented time. */
const FOOTAGE: ReadonlySet<VideoState> = new Set<VideoState>(["live", "buffering", "behind"]);

/** site_t at which the segment containing T began, or null if T is outside every segment. */
export function segmentStartAt(
  segments: readonly Segment[] | undefined,
  T: SiteTime,
): SiteTime | null {
  if (!segments || !Number.isFinite(T)) return null;
  for (const s of segments) {
    if (T >= s.site_t && T < s.site_t + s.duration) return s.site_t;
  }
  return null;
}

export interface DetectorInput {
  video: VideoState | undefined;
  /** Site time of the frame on screen (frame bus latest), if any. */
  presentedT: SiteTime | null;
  newestT: SiteTime | null;
  segments: readonly Segment[] | undefined;
}

/** "unknown" with no footage, otherwise lag = presentedT - max(newest det, segment start).
 *  Measuring from the segment start means a camera that just came back from a gap isn't
 *  called silent straight away. */
export function detectorState(i: DetectorInput): DetectorState {
  if (!i.video || !FOOTAGE.has(i.video) || i.presentedT == null || !Number.isFinite(i.presentedT))
    return "unknown";
  const segStart = segmentStartAt(i.segments, i.presentedT);
  const ref = Math.max(i.newestT ?? -Infinity, segStart ?? -Infinity);
  if (!Number.isFinite(ref)) return i.newestT == null ? "unknown" : "ok";
  const lag = i.presentedT - ref;
  if (lag > DET_SILENT_S) return "silent";
  if (lag > DET_LATE_S) return "late";
  return "ok";
}
