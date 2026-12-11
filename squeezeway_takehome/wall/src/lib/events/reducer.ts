// Cup counting. No I/O, no React, no clocks: the caller passes everything in.
//
// - The first copy of a pour id wins. Later duplicates are ignored (and logged if
//   they disagree with the first).
// - Verdicts are stored per pour id, separately from pours, because a verdict can
//   arrive before its pour.
// - A pour's effective verdict is the one with the greatest decided_at; a tie goes
//   to the higher seq.
// - A cup is a primary-model pour whose effective verdict isn't void. Its size is the
//   relabelled size if the effective verdict is a relabel, else the pour's own.
//
// The counter keeps its own maps, mutated in place because a backfill can be
// thousands of records, and hands out fresh BayCounts objects only for bays that changed.

import type { Bay, BayCounts, BayId, FeedItem, Pour, PourSize, Verdict } from "../contracts";
import { addPlaceholderBay, removeBay, upsertBay } from "../store/bays";
import type { ValidRecord } from "./parse";

export const FEED_CAP = 200;

/** Effective verdict: greatest decidedAt, ties broken by the higher seq. */
export function effectiveVerdict(vs: readonly Verdict[] | undefined): Verdict | null {
  if (!vs || vs.length === 0) return null;
  let best = vs[0];
  for (let i = 1; i < vs.length; i++) {
    const v = vs[i];
    if (v.decidedAt > best.decidedAt || (v.decidedAt === best.decidedAt && v.seq > best.seq))
      best = v;
  }
  return best;
}

export function computeBayCounts(
  pours: readonly Pour[],
  verdicts: ReadonlyMap<string, readonly Verdict[]>,
  primary: string,
): BayCounts {
  const c: BayCounts = {
    counted: 0,
    voided: 0,
    relabeled: 0,
    pendingVerdicts: 0,
    shadowPours: 0,
    bySize: { S: 0, M: 0, L: 0 },
    lastPour: null,
  };
  for (const p of pours) {
    if (p.model !== primary) {
      c.shadowPours++;
      continue;
    }
    const v = effectiveVerdict(verdicts.get(p.id));
    if (v?.status === "void") {
      c.voided++;
      continue;
    }
    let size: PourSize = p.size;
    if (!v) c.pendingVerdicts++;
    else if (v.status === "relabel" && v.size) {
      c.relabeled++;
      size = v.size;
    }
    c.counted++;
    c.bySize[size]++;
    if (!c.lastPour || p.tEnd > c.lastPour.tEnd) c.lastPour = { id: p.id, tEnd: p.tEnd, size };
  }
  return c;
}

/** What one batch of records changed. The client turns it into one store update. */
export interface BatchOut {
  /** New feed items, oldest first (arrival order). */
  feed: FeedItem[];
  /** Bays whose counts must be recomputed. */
  dirty: Set<BayId>;
  /** Working copy of the store's bays; replaced (not mutated) on change. */
  bays: Record<BayId, Bay>;
  baysChanged: boolean;
}

export function newBatchOut(bays: Record<BayId, Bay>): BatchOut {
  return { feed: [], dirty: new Set(), bays, baysChanged: false };
}

export interface Counter {
  readonly primary: string;
  /** Change the primary model. Returns true if it changed (every bay is then dirty). */
  setPrimary(model: string, out: BatchOut): boolean;
  /** Apply one validated record. `siteNow` dates stream records that carry no time. */
  apply(rec: ValidRecord, out: BatchOut, siteNow: number, seq?: number | null): void;
  countsFor(bay: BayId): BayCounts;
  /** Bay of a known pour (to fill in feed items for verdicts that arrived first). */
  bayOfPour(pourId: string): BayId | null;
  /** Every bay that has pours. */
  baysWithPours(): BayId[];
}

export function createCounter(primary: string): Counter {
  let prim = primary;
  const pours = new Map<string, Pour>();
  const poursByBay = new Map<BayId, Pour[]>();
  const verdicts = new Map<string, Verdict[]>();

  const effSize = (p: Pour | undefined, v: Verdict | null): PourSize | null =>
    v?.status === "relabel" && v.size ? v.size : (p?.size ?? null);

  function applyPour(p: Pour, out: BatchOut) {
    const prev = pours.get(p.id);
    if (prev) {
      if (
        prev.bay !== p.bay ||
        prev.model !== p.model ||
        prev.size !== p.size ||
        prev.tEnd !== p.tEnd ||
        prev.tStart !== p.tStart
      )
        console.warn(
          `[wall] conflicting duplicate pour ${p.id} (seq ${p.seq}); first copy (seq ${prev.seq}) kept`,
        );
      return;
    }
    pours.set(p.id, p);
    const list = poursByBay.get(p.bay);
    if (list) list.push(p);
    else poursByBay.set(p.bay, [p]);
    out.dirty.add(p.bay);
    out.feed.push({
      kind: "pour",
      key: `pour:${p.seq}`,
      seq: p.seq,
      bay: p.bay,
      siteT: p.tEnd,
      pourId: p.id,
      size: p.size,
      model: p.model,
      primary: p.model === prim,
    });
  }

  function applyVerdict(v: Verdict, out: BatchOut) {
    const list = verdicts.get(v.pour) ?? [];
    if (list.some((x) => x.seq === v.seq)) return;
    const before = effectiveVerdict(list);
    list.push(v);
    verdicts.set(v.pour, list);
    const after = effectiveVerdict(list);
    const pour = pours.get(v.pour);
    if (pour) out.dirty.add(pour.bay);
    const superseded = after !== v;
    const changedMind =
      !superseded &&
      before !== null &&
      (before.status !== v.status || (v.status === "relabel" && before.size !== v.size));
    out.feed.push({
      kind: "verdict",
      key: `verdict:${v.seq}`,
      seq: v.seq,
      bay: pour?.bay ?? null,
      siteT: v.decidedAt,
      pourId: v.pour,
      status: v.status,
      reason: v.reason,
      fromSize: v.status === "relabel" ? effSize(pour, before) : null,
      toSize: v.status === "relabel" ? v.size : null,
      changedMind,
      superseded,
    });
  }

  return {
    get primary() {
      return prim;
    },
    setPrimary(model, out) {
      if (!model || model === prim) return false;
      prim = model;
      for (const b of poursByBay.keys()) out.dirty.add(b);
      return true;
    },
    apply(rec, out, siteNow, seq = null) {
      switch (rec.type) {
        case "det":
          return; // dets go to the overlay's buffers, not here
        case "pour":
          return applyPour(rec.pour, out);
        case "verdict":
          return applyVerdict(rec.verdict, out);
        case "stream_added": {
          const at = rec.t ?? (Number.isFinite(siteNow) ? siteNow : null);
          const r = upsertBay(out.bays, rec.spec, at);
          if (r.change === "none") return;
          out.bays = r.bays;
          out.baysChanged = true;
          if (r.change === "updated") return;
          out.feed.push({
            kind: "stream_added",
            key: `stream_added:${rec.bay}:${seq ?? at ?? "?"}`,
            seq,
            bay: rec.bay,
            siteT: at ?? 0,
          });
          return;
        }
        case "stream_removed": {
          if (!out.bays[rec.bay]) {
            // Removed before this page knew it (reload after removal): keep it, as removed.
            out.bays = addPlaceholderBay(out.bays, rec.bay, rec.t);
            out.baysChanged = true;
            out.feed.push({
              kind: "stream_removed",
              key: `stream_removed:${rec.bay}:${seq ?? "?"}`,
              seq,
              bay: rec.bay,
              siteT: rec.t ?? 0,
            });
            return;
          }
          const at = rec.t ?? (Number.isFinite(siteNow) ? siteNow : null);
          const r = removeBay(out.bays, rec.bay, at);
          if (r.bays !== out.bays) {
            out.bays = r.bays;
            out.baysChanged = true;
          }
          if (!r.changed) return;
          out.bays = r.bays;
          out.baysChanged = true;
          out.feed.push({
            kind: "stream_removed",
            key: `stream_removed:${rec.bay}:${seq ?? at ?? "?"}`,
            seq,
            bay: rec.bay,
            siteT: at ?? 0,
          });
          return;
        }
      }
    },
    countsFor(bay) {
      return computeBayCounts(poursByBay.get(bay) ?? [], verdicts, prim);
    },
    bayOfPour(id) {
      return pours.get(id)?.bay ?? null;
    },
    baysWithPours() {
      return [...poursByBay.keys()];
    },
  };
}

/** Prepend a batch's items (oldest first) to the store feed (newest first), capped. */
export function mergeFeed(
  current: readonly FeedItem[],
  added: readonly FeedItem[],
  cap = FEED_CAP,
): FeedItem[] {
  const out: FeedItem[] = [];
  for (let i = added.length - 1; i >= 0 && out.length < cap; i--) out.push(added[i]);
  for (let i = 0; i < current.length && out.length < cap; i++) out.push(current[i]);
  return out;
}
