// Site clock anchored to the server. Site time comes from server_time_ms in /manifest
// plus performance.now(). Date.now() never feeds it, because the browser's wall clock
// can't be trusted to match the site.
//
// Each sample brackets a /manifest request with two performance.now() readings:
//
//   a = perf.now(); m = GET /manifest; b = perf.now()
//   offsetMs = m.server_time_ms + (b - a)/2 - b      (server ms at perf ms 0)
//   siteNow  = (perf.now() + offsetMs - t0_ms) / 1000
//
// The lowest-RTT sample of the last few is the anchor. Corrections under 1 s are slewed
// in over about a second so the videos don't jump; anything larger re-anchors at once and
// is logged. A changed t0 means the server restarted the recording, so that's a new session.
// One rAF loop works out displayT once per frame and hands it to the onTick subscribers.

import type { ClockSnapshot, Manifest, SiteClock, SiteTime } from "../contracts";

export interface SiteClockOptions {
  resolveUrl(p: string): string;
  delay: number;
  /** Poll period while healthy, ms. */
  pollMs?: number;
}

interface Sample {
  offsetMs: number;
  rttMs: number;
  at: number;
}

const SAMPLES_KEPT = 5;
const SLEW_MS = 1000;
const JUMP_MS = 1000;
const FETCH_TIMEOUT_MS = 2500;
const UNREACHABLE_AFTER = 3;

const now = () => performance.now();

function looksLikeManifest(m: unknown): m is Manifest {
  const x = m as Manifest;
  return (
    !!x &&
    typeof x === "object" &&
    Number.isFinite(x.t0_ms) &&
    Number.isFinite(x.server_time_ms) &&
    Array.isArray(x.streams)
  );
}

export function createSiteClock(opts: SiteClockOptions): SiteClock {
  const delay = opts.delay;
  const pollMs = opts.pollMs ?? 3000;

  let t0Ms: number | null = null;
  let samples: Sample[] = [];
  // The offset slews linearly from offFrom to offTo over SLEW_MS starting at slewStart.
  let offFrom = 0;
  let offTo = 0;
  let slewStart = 0;
  let anchored = false;

  let status: ClockSnapshot["status"] = "init";
  let rttMs: number | null = null;
  let lastSyncAt: number | null = null;
  let failures = 0;

  let frameDisplayT = NaN;
  let raf = 0;
  let pollTimer: ReturnType<typeof setTimeout> | null = null;
  let running = false;
  let inflight: AbortController | null = null;

  const statusSubs = new Set<(s: ClockSnapshot) => void>();
  const tickSubs = new Set<(t: SiteTime) => void>();
  const resetSubs = new Set<(t0: number) => void>();
  const manifestSubs = new Set<(m: Manifest) => void>();

  function offsetAt(t: number): number {
    const k = Math.min(1, Math.max(0, (t - slewStart) / SLEW_MS));
    return offFrom + (offTo - offFrom) * k;
  }

  function siteNow(): SiteTime {
    if (!anchored || t0Ms == null) return NaN;
    const t = now();
    return (t + offsetAt(t) - t0Ms) / 1000;
  }

  const snapshot = (): ClockSnapshot => ({
    status,
    t0Ms,
    delay,
    rttMs,
    lastSyncAt,
    consecutiveFailures: failures,
  });

  function emit<T>(set: Set<(x: T) => void>, x: T) {
    for (const cb of set) {
      try {
        cb(x);
      } catch (e) {
        console.warn("[clock] subscriber threw", e);
      }
    }
  }

  function applySample(m: Manifest, a: number, b: number) {
    const rtt = b - a;
    const sample: Sample = { offsetMs: m.server_time_ms + rtt / 2 - b, rttMs: rtt, at: b };
    if (t0Ms !== m.t0_ms) {
      const prev = t0Ms;
      t0Ms = m.t0_ms;
      samples = [sample];
      offFrom = offTo = sample.offsetMs;
      slewStart = b;
      anchored = true;
      rttMs = rtt;
      if (prev != null) {
        console.info(`[clock] t0 changed ${prev} -> ${m.t0_ms}: new session`);
        emit(resetSubs, m.t0_ms);
      }
      return;
    }
    samples.push(sample);
    if (samples.length > SAMPLES_KEPT) samples.shift();
    const best = samples.reduce((x, y) => (y.rttMs < x.rttMs ? y : x));
    rttMs = best.rttMs;
    const cur = offsetAt(b);
    const corr = best.offsetMs - cur;
    if (Math.abs(corr) >= JUMP_MS) {
      console.info(`[clock] re-anchor by ${(corr / 1000).toFixed(3)} s`);
      offFrom = offTo = best.offsetMs;
      slewStart = b;
    } else if (Math.abs(best.offsetMs - offTo) > 0.5) {
      offFrom = cur;
      offTo = best.offsetMs;
      slewStart = b;
    }
  }

  async function poll() {
    pollTimer = null;
    if (!running) return;
    const ctl = new AbortController();
    inflight = ctl;
    const timer = setTimeout(() => ctl.abort(), FETCH_TIMEOUT_MS);
    let ok = false;
    try {
      const a = now();
      const res = await fetch(opts.resolveUrl("/manifest"), {
        cache: "no-store",
        signal: ctl.signal,
      });
      const body: unknown = res.ok ? await res.json() : null;
      const b = now();
      if (looksLikeManifest(body)) {
        applySample(body, a, b);
        ok = true;
        failures = 0;
        lastSyncAt = b;
        const prevStatus = status;
        status = "ok";
        emit(statusSubs, snapshot());
        if (prevStatus !== "ok") console.info(`[clock] ${prevStatus} -> ok`);
        emit(manifestSubs, body);
      }
    } catch {
      // network error, abort, bad JSON: counted below
    } finally {
      clearTimeout(timer);
      if (inflight === ctl) inflight = null;
    }
    if (!ok) {
      failures++;
      if (failures >= UNREACHABLE_AFTER && status !== "unreachable" && anchored) {
        status = "unreachable";
        console.warn("[clock] server unreachable; ticking on the last anchor");
      }
      emit(statusSubs, snapshot());
    }
    if (!running) return;
    // A few quick samples while warming up so min-RTT has something to choose from.
    const next = !ok
      ? Math.min(5000, 500 * 2 ** Math.min(failures, 4))
      : samples.length < 3
        ? 150
        : pollMs;
    pollTimer = setTimeout(poll, next);
  }

  function frame() {
    if (!running) return;
    raf = requestAnimationFrame(frame);
    const s = siteNow();
    frameDisplayT = s - delay;
    if (!Number.isFinite(frameDisplayT)) return;
    emit(tickSubs, frameDisplayT);
  }

  return {
    siteNow,
    displayT: () => (Number.isFinite(frameDisplayT) ? frameDisplayT : siteNow() - delay),
    delay,
    snapshot,
    subscribe(cb) {
      statusSubs.add(cb);
      return () => void statusSubs.delete(cb);
    },
    onTick(cb) {
      tickSubs.add(cb);
      return () => void tickSubs.delete(cb);
    },
    onSessionReset(cb) {
      resetSubs.add(cb);
      return () => void resetSubs.delete(cb);
    },
    onManifest(cb) {
      manifestSubs.add(cb);
      return () => void manifestSubs.delete(cb);
    },
    start() {
      if (running) return;
      running = true;
      void poll();
      raf = requestAnimationFrame(frame);
    },
    stop() {
      running = false;
      cancelAnimationFrame(raf);
      if (pollTimer) clearTimeout(pollTimer);
      pollTimer = null;
      inflight?.abort();
    },
  };
}
