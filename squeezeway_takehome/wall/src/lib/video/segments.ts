// Pure segment mapping between site time and a stream's file (media) time.
// Segments come from the manifest; each says file_t lines up with site_t for `duration`
// seconds. We don't assume they're sorted, unique or non-empty, and skip malformed ones.

import type { Segment } from "../types";

function valid(segs: readonly Segment[] | null | undefined): Segment[] {
  if (!Array.isArray(segs)) return [];
  return segs.filter(
    (g) =>
      g != null &&
      Number.isFinite(g.file_t) &&
      Number.isFinite(g.site_t) &&
      Number.isFinite(g.duration) &&
      g.duration > 0,
  );
}

/** File time shown at site time T, or null when T has no footage (gap, before, after). */
export function siteToFile(segs: readonly Segment[] | null | undefined, T: number): number | null {
  if (!Number.isFinite(T)) return null;
  for (const g of valid(segs))
    if (g.site_t <= T && T < g.site_t + g.duration) return g.file_t + (T - g.site_t);
  return null;
}

/** Site time of a media (file) time, or null when the file time is outside every segment.
 *  A frame exactly on a segment's end maps to that segment (the last frame before a gap). */
export function fileToSite(
  segs: readonly Segment[] | null | undefined,
  mediaTime: number,
): number | null {
  if (!Number.isFinite(mediaTime)) return null;
  const vs = valid(segs);
  for (const g of vs)
    if (g.file_t <= mediaTime && mediaTime < g.file_t + g.duration)
      return g.site_t + (mediaTime - g.file_t);
  // Tolerate a frame that lands a hair past a segment end (rounding in the container).
  for (const g of vs)
    if (mediaTime >= g.file_t + g.duration && mediaTime - (g.file_t + g.duration) < 0.05)
      return g.site_t + (mediaTime - g.file_t);
  return null;
}

/** Earliest segment start strictly after T (site time), or null if none. */
export function nextSegmentStart(
  segs: readonly Segment[] | null | undefined,
  T: number,
): number | null {
  let best: number | null = null;
  for (const g of valid(segs))
    if (g.site_t > T && (best == null || g.site_t < best)) best = g.site_t;
  return best;
}

export type FootageAt =
  | { kind: "footage"; fileT: number }
  | { kind: "not_started"; resumesAt: number | null }
  | { kind: "gap"; resumesAt: number | null }
  | { kind: "ended" }
  | { kind: "none" }; // no valid segments at all

/** Classifies site time T for a stream: footage, before the first segment, between, after the last. */
export function footageAt(segs: readonly Segment[] | null | undefined, T: number): FootageAt {
  const vs = valid(segs);
  if (!vs.length || !Number.isFinite(T)) return { kind: "none" };
  const f = siteToFile(vs, T);
  if (f != null) return { kind: "footage", fileT: f };
  const first = Math.min(...vs.map((g) => g.site_t));
  const last = Math.max(...vs.map((g) => g.site_t + g.duration));
  if (T < first) return { kind: "not_started", resumesAt: first };
  if (T >= last) return { kind: "ended" };
  return { kind: "gap", resumesAt: nextSegmentStart(vs, T) };
}

/** Largest file time covered by any segment (end of footage in the file). */
export function fileEnd(segs: readonly Segment[] | null | undefined): number {
  let e = 0;
  for (const g of valid(segs)) e = Math.max(e, g.file_t + g.duration);
  return e;
}

/** File time of the newest footage that exists at site time `now` (the camera's live edge), or -1. */
export function liveFileEdge(segs: readonly Segment[] | null | undefined, now: number): number {
  let edge = -1;
  for (const g of valid(segs))
    if (now >= g.site_t) edge = Math.max(edge, g.file_t + Math.min(g.duration, now - g.site_t));
  return edge;
}
