// Per-bay detection buffers. The event client feeds them (dets.feed), the overlay reads them once
// per presented frame. Never React state. Nothing here throws.

import type { BayId, Det, DetBuffer, DetBufferRegistry, SiteTime } from "../contracts";
import { upperBound } from "./match";

/** Dets older than (newest t − this) are dropped on insert so a bay without an overlay (no
 *  video, tile hidden) cannot grow without bound. Far longer than any det latency or delay. */
export const RETAIN_S = 30;

/** DetBuffer plus read access the overlay needs for D-005 (cadence estimate, per-model lists). */
export interface OverlayDetBuffer extends DetBuffer {
  /** Dets for one model, sorted by t. Do not mutate. */
  list(model: string): readonly Det[];
  models(): string[];
}

/** DetBufferRegistry plus the late-det bookkeeping (Contract change C-301). */
export interface OverlayDetRegistry extends DetBufferRegistry {
  get(bay: BayId): OverlayDetBuffer;
  /** The overlay reports the site time of every presented frame. A det fed later with t ≤ that
   *  time arrived after its frame was on screen: it is counted in lateCount. */
  notePresented(bay: BayId, siteT: SiteTime): void;
}

export function isOverlayRegistry(r: DetBufferRegistry): r is OverlayDetRegistry {
  return typeof (r as Partial<OverlayDetRegistry>).notePresented === "function";
}
export function isOverlayBuffer(b: DetBuffer): b is OverlayDetBuffer {
  return typeof (b as Partial<OverlayDetBuffer>).list === "function";
}

const EMPTY: readonly Det[] = Object.freeze([]);

function createBuffer(): OverlayDetBuffer {
  const byModel = new Map<string, Det[]>();
  const seqs = new Set<number>();
  const newest = new Map<string, SiteTime>();
  let size = 0;

  function dropFront(arr: Det[], n: number) {
    for (let i = 0; i < n; i++) seqs.delete(arr[i].seq);
    arr.splice(0, n);
    size -= n;
  }

  return {
    insert(det) {
      if (!det || !Number.isFinite(det.t) || typeof det.model !== "string") return;
      if (Number.isFinite(det.seq) && seqs.has(det.seq)) return;
      let arr = byModel.get(det.model);
      if (!arr) byModel.set(det.model, (arr = []));
      const top = newest.get(det.model);
      if (top != null && det.t < top - RETAIN_S) return;
      // D-002: same (model, t) → the later arrival replaces the earlier.
      const i = upperBound(arr, det.t);
      if (i > 0 && arr[i - 1].t === det.t) {
        seqs.delete(arr[i - 1].seq);
        arr[i - 1] = det;
      } else {
        arr.splice(i, 0, det);
        size++;
      }
      if (Number.isFinite(det.seq)) seqs.add(det.seq);
      if (top == null || det.t > top) {
        newest.set(det.model, det.t);
        const cut = upperBound(arr, det.t - RETAIN_S - 1e-9);
        // upperBound returns first t > x; everything before is older than the window.
        if (cut > 0) dropFront(arr, cut);
      }
    },
    match(t, tol, model) {
      const arr = byModel.get(model);
      if (!arr || !arr.length || !Number.isFinite(t)) return null;
      const i = upperBound(arr, t);
      let best: Det | null = null;
      for (const d of [arr[i - 1], arr[i]]) {
        if (!d || Math.abs(d.t - t) > tol) continue;
        if (!best || Math.abs(d.t - t) < Math.abs(best.t - t)) best = d;
      }
      return best;
    },
    pruneBefore(t) {
      if (!Number.isFinite(t)) return;
      for (const arr of byModel.values()) {
        let n = 0;
        while (n < arr.length && arr[n].t < t) n++;
        if (n) dropFront(arr, n);
      }
    },
    newestT(model) {
      return newest.get(model) ?? null;
    },
    get size() {
      return size;
    },
    list(model) {
      return byModel.get(model) ?? EMPTY;
    },
    models() {
      return [...byModel.keys()];
    },
  };
}

export function createDetRegistry(): OverlayDetRegistry {
  const buffers = new Map<BayId, OverlayDetBuffer>();
  const presented = new Map<BayId, SiteTime>();
  const late = new Map<BayId, number>();

  function get(bay: BayId): OverlayDetBuffer {
    let b = buffers.get(bay);
    if (!b) buffers.set(bay, (b = createBuffer()));
    return b;
  }

  return {
    feed(det) {
      try {
        if (!det || typeof det.bay !== "string") return;
        const shown = presented.get(det.bay);
        const buf = get(det.bay);
        buf.insert(det);
        // Count only dets the buffer accepted (not a repeated seq, not past retention).
        const arr = buf.list(det.model);
        const i = upperBound(arr, det.t);
        const accepted = i > 0 && arr[i - 1] === det;
        if (accepted && shown != null && det.t <= shown) {
          late.set(det.bay, (late.get(det.bay) ?? 0) + 1);
        }
      } catch {
        // never throw into the event client
      }
    },
    get,
    lateCount(bay) {
      return late.get(bay) ?? 0;
    },
    clearAll() {
      buffers.clear();
      presented.clear();
      late.clear();
    },
    notePresented(bay, siteT) {
      if (Number.isFinite(siteT)) presented.set(bay, siteT);
    },
  };
}
