// Pure det-to-frame matching, plus holding the last boxes briefly when a frame has no det.
// The detector runs on every other frame, so half the frames on screen have no det of
// their own; matching is on site time t, never frame_idx.

/** Anything with a site time. Dets satisfy it. */
export interface Timed {
  t: number;
}

/** How many recent spacings the cadence estimate looks at. */
export const CADENCE_WINDOW = 16;
/** A det matches frames up to this many cadences after it. */
export const MATCH_BEFORE_CADENCES = 1.5;
/** ...and up to this many cadences before it (t rounding, rVFC mediaTime jitter). */
export const MATCH_AFTER_CADENCES = 0.5;
/** Hold the last matched boxes this long when a frame has no det. A few frames of slightly
 *  stale boxes look steady where flashing boxes look broken, and it's short enough that a
 *  detector stall never leaves a ghost box behind. */
export const HOLD_MS = 120;

/** Median spacing of the most recent dets (sorted by t). Zero/negative gaps are ignored.
 *  Falls back to `fallback` (2 / nominal fps) with fewer than 3 usable spacings. */
export function estimateCadence(sorted: readonly Timed[], fallback: number): number {
  const gaps: number[] = [];
  for (let i = sorted.length - 1; i > 0 && gaps.length < CADENCE_WINDOW; i--) {
    const g = sorted[i].t - sorted[i - 1].t;
    if (g > 1e-6 && Number.isFinite(g)) gaps.push(g);
  }
  if (gaps.length < 3) return fallback;
  gaps.sort((a, b) => a - b);
  const m = gaps.length >> 1;
  return gaps.length % 2 ? gaps[m] : (gaps[m - 1] + gaps[m]) / 2;
}

/** Index of the first element with t > T (binary search, sorted input). */
export function upperBound(sorted: readonly Timed[], T: number): number {
  let lo = 0,
    hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (sorted[mid].t <= T) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** For presented site time T: the det with the greatest t <= T within 1.5 cadences, or one
 *  just after T within half a cadence. The nearer wins and ties go to the earlier. Otherwise
 *  null, so a late or silent detector shows no box rather than a stale one. */
export function pickDet<D extends Timed>(
  sorted: readonly D[],
  T: number,
  cadence: number,
): D | null {
  if (!Number.isFinite(T) || !(cadence > 0) || sorted.length === 0) return null;
  const i = upperBound(sorted, T);
  const before = i > 0 ? sorted[i - 1] : null;
  const after = i < sorted.length ? sorted[i] : null;
  const okBefore = before && T - before.t <= cadence * MATCH_BEFORE_CADENCES ? before : null;
  const okAfter = after && after.t - T <= cadence * MATCH_AFTER_CADENCES ? after : null;
  if (okBefore && okAfter) return after!.t - T < T - before!.t ? okAfter : okBefore;
  return okBefore ?? okAfter;
}

/** Hold state carried between frames by the overlay. */
export interface Hold<D> {
  det: D | null;
  /** presentedAt (ms) of the frame it was last matched on. */
  at: number;
}

/** What to draw this frame: the match if any, else the previous match for up to HOLD_MS,
 *  else nothing. */
export function applyHold<D>(
  match: D | null,
  prev: Hold<D>,
  presentedAt: number,
  holdMs = HOLD_MS,
): { draw: D | null; next: Hold<D> } {
  if (match) return { draw: match, next: { det: match, at: presentedAt } };
  if (prev.det && presentedAt - prev.at >= 0 && presentedAt - prev.at <= holdMs)
    return { draw: prev.det, next: prev };
  return { draw: null, next: { det: null, at: presentedAt } };
}
