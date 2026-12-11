// SSE client for /events: full backfill, reconnect without loss or duplicates,
// one store update per animation frame.
//
// - The first connect asks for `since=-1`. The server sends seq > since, and with
//   no `since` at all it sends no backlog.
// - On the server's planned drops, the native EventSource reconnects by itself and
//   sends Last-Event-ID.
// - If the server is down, EventSource can end up CLOSED for good. We then recreate
//   it with `since=<lastSeq>`, backing off from 0.5 s up to 5 s.
// - Ingest dedupes by seq, so a replay after reconnecting is harmless.
// - Safe to import under node: browser globals are only touched inside start().

import type { DetBufferRegistry, StreamHealth, WallStoreApi } from "../contracts";
import { createIngest } from "./ingest";

export interface EventClientOpts {
  store: WallStoreApi;
  dets: DetBufferRegistry;
  resolveUrl(p: string): string;
  siteNow(): number;
  /** For tests; defaults to globalThis.EventSource. */
  EventSourceImpl?: typeof EventSource;
}

export interface EventClient {
  start(): void;
  stop(): void;
  /** New session: wipe the store and detections, backfill again from since=-1. */
  resync(): void;
}

const BACKOFF_MIN_MS = 500;
const BACKOFF_MAX_MS = 5000;
/** Reconnecting longer than this without an open means the server is down. */
const DOWN_AFTER_MS = 5000;
/** A flush smaller than this after connect means the backlog has drained. */
const BACKFILL_DONE_BELOW = 50;
/** If the tab is hidden, rAF never fires; flush on a timer instead. */
const FLUSH_FALLBACK_MS = 100;

export function createEventClient(opts: EventClientOpts): EventClient {
  const mono = () => (typeof performance !== "undefined" ? performance.now() : Date.now());
  const ingest = createIngest({
    store: opts.store,
    dets: opts.dets,
    siteNow: opts.siteNow,
    monoNow: mono,
  });

  let es: EventSource | null = null;
  let running = false;
  let opened = 0; // opens since start/resync
  let backoff = BACKOFF_MIN_MS;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let downTimer: ReturnType<typeof setTimeout> | null = null;
  let rafId: number | null = null;
  let flushTimer: ReturnType<typeof setTimeout> | null = null;

  const ESImpl = (): typeof EventSource | undefined =>
    opts.EventSourceImpl ?? (typeof EventSource !== "undefined" ? EventSource : undefined);

  function setStatus(s: StreamHealth["status"], extra?: Partial<StreamHealth>) {
    ingest.setStatus(s, extra);
    scheduleFlush();
  }

  function flush() {
    if (rafId !== null && typeof cancelAnimationFrame !== "undefined") cancelAnimationFrame(rafId);
    if (flushTimer !== null) clearTimeout(flushTimer);
    rafId = null;
    flushTimer = null;
    let n = 0;
    try {
      n = ingest.flush();
    } catch (e) {
      console.warn("[wall] event flush failed", e);
    }
    if (ingest.health().status === "backfilling" && n < BACKFILL_DONE_BELOW) {
      ingest.setStatus("live");
      scheduleFlush();
    }
  }

  function scheduleFlush() {
    if (rafId !== null || flushTimer !== null) return;
    const visible = typeof document === "undefined" || !document.hidden;
    if (visible && typeof requestAnimationFrame !== "undefined")
      rafId = requestAnimationFrame(flush);
    // Fallback in case rAF is throttled (hidden tab) or absent (node).
    flushTimer = setTimeout(flush, FLUSH_FALLBACK_MS);
  }

  function clearTimers() {
    if (retryTimer !== null) clearTimeout(retryTimer);
    if (downTimer !== null) clearTimeout(downTimer);
    retryTimer = downTimer = null;
  }

  function closeEs() {
    if (!es) return;
    es.onopen = es.onmessage = es.onerror = null;
    try {
      es.close();
    } catch {
      /* ignore */
    }
    es = null;
  }

  function armDownTimer() {
    if (downTimer !== null) return;
    downTimer = setTimeout(() => {
      downTimer = null;
      if (running && ingest.health().status === "reconnecting") setStatus("down");
    }, DOWN_AFTER_MS);
  }

  function connect() {
    if (!running) return;
    const Impl = ESImpl();
    if (!Impl) {
      setStatus("down");
      return;
    }
    closeEs();
    const url = opts.resolveUrl(`/events?since=${ingest.lastSeq}`);
    let source: EventSource;
    try {
      source = new Impl(url);
    } catch (e) {
      console.warn("[wall] EventSource failed", e);
      onClosed();
      return;
    }
    es = source;

    source.onopen = () => {
      if (es !== source) return;
      backoff = BACKOFF_MIN_MS;
      if (downTimer !== null) clearTimeout(downTimer);
      downTimer = null;
      opened++;
      const h = ingest.health();
      setStatus(
        ingest.lastSeq < 0 ? "backfilling" : "live",
        opened > 1 ? { reconnects: h.reconnects + 1 } : undefined,
      );
    };

    source.onmessage = (e: MessageEvent) => {
      if (es !== source) return;
      const id =
        typeof e.lastEventId === "string" && e.lastEventId !== "" ? Number(e.lastEventId) : NaN;
      ingest.push(Number.isFinite(id) ? id : null, typeof e.data === "string" ? e.data : "");
      scheduleFlush();
    };

    source.onerror = () => {
      if (es !== source) return;
      const st = ingest.health().status;
      if (st !== "down" && st !== "reconnecting") setStatus("reconnecting");
      armDownTimer();
      if (source.readyState === 2 /* CLOSED */) onClosed();
      // CONNECTING: the browser retries itself, with Last-Event-ID.
    };
  }

  function onClosed() {
    closeEs();
    if (!running || retryTimer !== null) return;
    const st = ingest.health().status;
    if (st !== "down" && st !== "reconnecting") setStatus("reconnecting");
    armDownTimer();
    retryTimer = setTimeout(() => {
      retryTimer = null;
      connect();
    }, backoff);
    backoff = Math.min(BACKOFF_MAX_MS, backoff * 2);
  }

  // A manifest that changes the primary model or arrives after the backfill needs a
  // recount (and placeholder bays) even if no new record comes in.
  let unsubStore: (() => void) | null = null;

  return {
    start() {
      if (running) return;
      running = true;
      unsubStore ??= opts.store.subscribe((s, prev) => {
        if (s.primaryModel !== prev.primaryModel || s.site !== prev.site) scheduleFlush();
      });
      opened = 0;
      setStatus("connecting");
      connect();
    },
    stop() {
      running = false;
      unsubStore?.();
      unsubStore = null;
      clearTimers();
      closeEs();
      flush();
    },
    resync() {
      const wasRunning = running;
      running = false;
      clearTimers();
      closeEs();
      if (rafId !== null && typeof cancelAnimationFrame !== "undefined")
        cancelAnimationFrame(rafId);
      if (flushTimer !== null) clearTimeout(flushTimer);
      rafId = null;
      flushTimer = null;
      try {
        opts.store.getState().actions.reset();
      } catch (e) {
        console.warn("[wall] store reset failed", e);
      }
      try {
        opts.dets.clearAll();
      } catch (e) {
        console.warn("[wall] det reset failed", e);
      }
      ingest.reset();
      backoff = BACKOFF_MIN_MS;
      if (wasRunning) {
        running = true;
        opened = 0;
        setStatus("connecting");
        connect();
      }
    },
  };
}
