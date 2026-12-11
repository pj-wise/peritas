// Transport-free half of the event client: dedupe by seq, parse, count, and write
// the store once per flush. The SSE client (client.ts) and the replay tests both
// drive this. No browser globals.

import type {
  BayCounts,
  BayId,
  Det,
  DetBufferRegistry,
  FeedItem,
  StreamHealth,
  WallStoreApi,
} from "../contracts";
import { addPlaceholderBay } from "../store/bays";
import { initialStreamHealth } from "../store/wallStore";
import { parseRecord, type ValidRecord } from "./parse";
import { createCounter, mergeFeed, newBatchOut, type Counter } from "./reducer";

export const RECENT_BAD_CAP = 20;

export interface IngestOpts {
  store: WallStoreApi;
  dets: DetBufferRegistry;
  siteNow(): number;
  /** Monotonic ms (performance.now()). */
  monoNow?(): number;
}

export interface Ingest {
  /** Queue one SSE message. Returns false if its seq was already seen. */
  push(seq: number | null, data: string): boolean;
  /** Apply everything queued in one store update. Returns the number of records applied. */
  flush(): number;
  readonly pending: number;
  /** Highest seq received (queued or applied); -1 before any. */
  readonly lastSeq: number;
  /** Stream health as this ingest sees it (status is set by the transport). */
  health(): StreamHealth;
  setStatus(status: StreamHealth["status"], extra?: Partial<StreamHealth>): void;
  /** Forget everything (new session). Does not touch the store; the caller resets it. */
  reset(): void;
}

const defaultMono = () => (typeof performance !== "undefined" ? performance.now() : Date.now());

/** How far past site time now a record's own time may be (clock skew between server and wall). */
const FUTURE_SLACK_S = 5;

function recordTime(rec: ValidRecord): number | null {
  switch (rec.type) {
    case "det":
      return rec.det.t;
    case "pour":
      return rec.pour.tEnd;
    case "verdict":
      return rec.verdict.decidedAt;
    default:
      return rec.t;
  }
}

function recordBay(rec: ValidRecord): string | null {
  switch (rec.type) {
    case "det":
      return rec.det.bay;
    case "pour":
      return rec.pour.bay;
    case "verdict":
      return null;
    default:
      return rec.bay;
  }
}

export function createIngest(opts: IngestOpts): Ingest {
  const mono = opts.monoNow ?? defaultMono;
  let counter: Counter = createCounter(opts.store.getState().primaryModel);
  let lastSeq = -1;
  let queue: Array<{ seq: number | null; data: string; at: number }> = [];
  let health: StreamHealth = initialStreamHealth();
  let healthDirty = true;

  function markBad(seq: number | null, reason: string, bay: string | null, data: string) {
    health.malformed++;
    if (bay) health.malformedByBay[bay] = (health.malformedByBay[bay] ?? 0) + 1;
    health.recentBad.unshift({ seq, reason, raw: data.slice(0, 120) });
    if (health.recentBad.length > RECENT_BAD_CAP) health.recentBad.length = RECENT_BAD_CAP;
  }

  return {
    push(seq, data) {
      if (seq !== null) {
        if (seq <= lastSeq) return false;
        lastSeq = seq;
      }
      queue.push({ seq, data: typeof data === "string" ? data : String(data), at: mono() });
      health.lastMessageAt = mono();
      healthDirty = true;
      return true;
    },

    flush() {
      const items = queue;
      queue = [];
      const state = opts.store.getState();
      if (items.length === 0 && !healthDirty && counter.primary === state.primaryModel) return 0;
      const out = newBatchOut(state.bays);
      counter.setPrimary(state.primaryModel, out);
      const mi = state.modelInput;
      const siteNow = opts.siteNow();
      // Copy-on-write for the health object handed to the store.
      health = {
        ...health,
        malformedByBay: { ...health.malformedByBay },
        recentBad: [...health.recentBad],
      };
      let poursSeen = false;

      for (const it of items) {
        const res = parseRecord(it.data, it.seq ?? -1, mi);
        if (!res.ok) {
          if (res.kind === "unknown") health.unknownType++;
          else markBad(it.seq, res.reason, res.bay, it.data);
          continue;
        }
        const rec = res.record;
        // A record from the future can't be true: dets follow their frame, pours follow t_end,
        // verdicts follow decided_at. One such record would otherwise win every verdict
        // comparison or make the detector look on time forever (D-108). Only checked once the
        // clock is anchored; the parser's plausibility bound covers the window before that.
        const tRec = recordTime(rec);
        if (Number.isFinite(siteNow) && tRec != null && tRec > siteNow + FUTURE_SLACK_S) {
          markBad(it.seq, `time ${tRec} is after site time now`, recordBay(rec), it.data);
          continue;
        }
        if (rec.type === "det") {
          health.droppedBoxes += rec.clampedBoxes;
          const det: Det = { ...rec.det, seq: it.seq ?? -1, arrivedAt: it.at };
          try {
            opts.dets.feed(det);
          } catch (e) {
            console.warn("[wall] det buffer rejected a det", e);
          }
          continue;
        }
        if (rec.type === "pour") poursSeen = true;
        counter.apply(rec, out, siteNow, it.seq);
      }

      // Bays with pours but no Bay: they left /manifest before this page loaded. Keep
      // them as removed placeholders so their cups stay on the wall (D-106b). Wait for
      // the first manifest so a backfill that beats it doesn't scramble the grid order.
      if (state.site !== null || Object.keys(out.bays).length > 0) {
        for (const b of counter.baysWithPours()) {
          if (out.bays[b]) continue;
          out.bays = addPlaceholderBay(out.bays, b, null);
          out.baysChanged = true;
        }
      }

      health.lastSeq = lastSeq;
      const patch: Parameters<typeof state.actions.applyBatch>[0] = { stream: health };
      healthDirty = false;
      if (out.baysChanged) patch.bays = out.bays;
      if (out.dirty.size > 0) {
        const counts: Record<BayId, BayCounts> = { ...state.counts };
        for (const b of out.dirty) counts[b] = counter.countsFor(b);
        patch.counts = counts;
      }
      if (out.feed.length > 0 || poursSeen) {
        let feed: FeedItem[] = mergeFeed(state.feed, out.feed);
        if (poursSeen) {
          // Verdicts that arrived before their pour had no bay; fill it in now.
          feed = feed.map((f) => {
            if (f.kind !== "verdict" || f.bay !== null) return f;
            const bay = counter.bayOfPour(f.pourId);
            return bay ? { ...f, bay } : f;
          });
        }
        patch.feed = feed;
      }
      try {
        state.actions.applyBatch(patch);
      } catch (e) {
        console.warn("[wall] store rejected a batch", e);
      }
      return items.length;
    },

    get pending() {
      return queue.length;
    },
    get lastSeq() {
      return lastSeq;
    },
    health: () => health,
    setStatus(status, extra) {
      if (health.status === status && !extra) return;
      health = {
        ...health,
        ...extra,
        status,
        since: health.status === status ? health.since : mono(),
      };
      healthDirty = true;
    },
    reset() {
      counter = createCounter(opts.store.getState().primaryModel);
      lastSeq = -1;
      queue = [];
      health = initialStreamHealth();
      healthDirty = true;
    },
  };
}
