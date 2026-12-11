// Bounded byte-range fetch for live camera files, through the shared limiter.
//
// The site server holds a range that reaches past the camera's live edge open until the
// footage exists. So we don't park a socket there, a read that goes quiet for `idleMs`
// past the point we know is available is aborted and returns what it got, which is
// exactly the bytes that exist now. A read that goes quiet before that point is a slow
// uplink rather than the live edge, so it keeps reading (up to `maxMs`).

import { slowLimiter, videoLimiter } from "./limiter";

export interface RangeResult {
  status: number;
  /** Seconds, from Retry-After on a 503. */
  retryAfter: number | null;
  /** Total file size from Content-Range, if given. */
  total: number | null;
  /** Bytes delivered to onChunk. */
  received: number;
  /** True if the read was cut because it went quiet at the live edge. */
  hitEdge: boolean;
  /** Bytes per second over the read (null if it hit the edge or got too little to tell). */
  bps: number | null;
  /** True if maxMs cut the read short. */
  timedOut: boolean;
}

export interface RangeOpts {
  url: string;
  start: number;
  end: number; // inclusive
  /** Bytes known to exist (absolute offset). Quiet reads past this count as the live edge. */
  knownAvailable: number;
  idleMs: number;
  /** Quiet time tolerated before knownAvailable (slow uplink) before giving up and retrying. */
  slowIdleMs: number;
  maxMs: number;
  /** "slow": the separate lane for bays measured below their bitrate. */
  lane?: "main" | "slow";
  signal: AbortSignal;
  onChunk(bytes: Uint8Array): void;
}

function parseRetryAfter(v: string | null): number | null {
  if (!v) return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

export async function rangeFetch(o: RangeOpts): Promise<RangeResult> {
  const release = await (o.lane === "slow" ? slowLimiter : videoLimiter).acquire(o.signal);
  const ctl = new AbortController();
  const onOuterAbort = () => ctl.abort();
  o.signal.addEventListener("abort", onOuterAbort, { once: true });
  let idleTimer: ReturnType<typeof setTimeout> | null = null;
  let hitEdge = false;
  let received = 0;
  let timedOut = false;
  const t0 = performance.now();
  let firstAt: number | null = null;
  try {
    const res = await fetch(o.url, {
      headers: { Range: `bytes=${o.start}-${o.end}` },
      cache: "no-store",
      signal: ctl.signal,
    });
    const cr = res.headers.get("Content-Range");
    const m = cr ? /\/(\d+)\s*$/.exec(cr) : null;
    const total = m ? Number(m[1]) : null;
    const base = {
      status: res.status,
      retryAfter: parseRetryAfter(res.headers.get("Retry-After")),
      total,
    };
    if (res.status !== 206 && res.status !== 200) {
      try {
        await res.body?.cancel();
      } catch {}
      return { ...base, received: 0, hitEdge: false, bps: null, timedOut: false };
    }
    if (!res.body) return { ...base, received: 0, hitEdge: false, bps: null, timedOut: false };
    const reader = res.body.getReader();
    const armIdle = () => {
      if (idleTimer) clearTimeout(idleTimer);
      const atEdge = o.start + received >= o.knownAvailable;
      idleTimer = setTimeout(
        () => {
          hitEdge = atEdge;
          ctl.abort();
        },
        atEdge ? o.idleMs : o.slowIdleMs,
      );
    };
    armIdle();
    for (;;) {
      let r: ReadableStreamReadResult<Uint8Array>;
      try {
        r = await reader.read();
      } catch {
        break; // aborted (idle/edge/outer) or network error: keep what we got
      }
      if (r.done) break;
      if (firstAt == null) firstAt = performance.now();
      received += r.value.byteLength;
      o.onChunk(r.value);
      armIdle();
      if (performance.now() - t0 > o.maxMs) {
        timedOut = true;
        ctl.abort();
        break;
      }
    }
    if (o.signal.aborted) hitEdge = false;
    const span = performance.now() - t0;
    const bps = !hitEdge && received > 16 * 1024 && span > 50 ? (received / span) * 1000 : null;
    return { ...base, received, hitEdge, bps, timedOut };
  } finally {
    if (idleTimer) clearTimeout(idleTimer);
    o.signal.removeEventListener("abort", onOuterAbort);
    release();
  }
}
