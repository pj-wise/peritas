// Per-bay video controller. Each bay is a <video> fed through Media Source Extensions
// with bounded range fetches rather than a plain src: a native <video> leaves a request
// parked at the camera's live edge, and with HTTP/1.1's six sockets per host a handful of
// bays starve the event stream. The shared clock keeps every bay on the same display time.
//
// Media time is file time (we don't set timestampOffset); the manifest segments map it
// to site time.
//
// Feeding: first read the header (everything before the first cluster, which the server
// always serves) to get the init segment and the Cues. After that, read from a cluster
// offset onward in bounded ranges through the shared limiter, never leaving a request
// parked at the live edge. Jumps land on a Cue, i.e. a keyframe cluster.
//
// Sync runs at about 10 Hz off clock.onTick, aiming at siteToFile(displayT). More than
// 0.5 s off and we seek (rate-limited); between 0.02 and 0.5 s we nudge playbackRate;
// otherwise we play at rate 1.
//
// Health goes to the store only when the state changes, or when lagS moves by > 0.1 s.

import type {
  Bay,
  PresentedFrameBus,
  SiteClock,
  VideoHealth,
  VideoState,
  WallStoreApi,
} from "../contracts";
import { fileEnd, fileToSite, footageAt, liveFileEdge, siteToFile } from "./segments";
import { bytesAvailable, clusterFor, parseWebmHeader, type WebmIndex } from "./webm";
import { rangeFetch } from "./rangeFetch";

const HIDDEN_STATES = new Set<VideoState>([
  "gap",
  "not_started",
  "ended",
  "removed",
  "error",
  "unavailable",
]);

export const MIME = 'video/webm; codecs="vp9"';

const CONTROL_HZ = 10;
const SEEK_THRESHOLD_S = 0.5;
const NUDGE_DEADBAND_S = 0.02;
const NUDGE_GAIN = 2;
const SEEK_MIN_INTERVAL_MS = 1000;
const HUGE_JUMP_S = 3;
const FETCH_CHUNK = 128 * 1024;
const AHEAD_TARGET_S = 3; // stop fetching when this much is buffered past want
const EDGE_IDLE_MS = 70;
const EDGE_PROBE_AHEAD_S = 0.4;
const KNOWN_MARGIN_S = 0.1;
const BUFFERING_LAG_S = 0.25;
const SLOW_IDLE_MS = 2000;
const FETCH_MAX_MS = 8000;
const MAIN_LANE_MAX_MS = 1200; // longest a healthy bay's read may hold a shared slot
const SLOW_LANE_MAX_MS = 2500; // slow bays take turns on their lane
const SLOW_RATIO = 1.2; // slower than 1.2x the file's own bitrate -> slow lane
const FAST_RATIO = 2; // back to the main lane once a read beats 2x the bitrate
const EDGE_POLL_MS = 250;
const KEEP_BEHIND_S = 30;
const BEHIND_MAX_LAG_S = 6; // a slow-uplink bay jumps forward once it trails this far
const BEHIND_ENTER_MS = 1500;
const PREROLL_S = 2.5; // start fetching the next segment this long before it begins
const BACKOFF_MIN_MS = 2000;
const BACKOFF_MAX_MS = 10000;
/** Never hammer a camera faster than this, whatever Retry-After says. */
const RETRY_FLOOR_MS = 500;

/** How long to wait after a 503. If the camera sends Retry-After we use it: the camera knows
 *  when it will be ready, and our growing backoff used to overshoot (in train_01, bay5 stayed
 *  dark 3.5 s after its camera came back at 6 s). Without one we use our own backoff.
 *  Clamped either way. */
export function wait503(retryAfterS: number | null | undefined, backoffMs: number): number {
  const ms =
    retryAfterS != null && Number.isFinite(retryAfterS) && retryAfterS >= 0
      ? retryAfterS * 1000
      : backoffMs;
  return Math.min(BACKOFF_MAX_MS, Math.max(RETRY_FLOOR_MS, ms));
}

export interface BayControllerDeps {
  video: HTMLVideoElement;
  bay: Bay;
  clock: SiteClock;
  frames: PresentedFrameBus;
  store: WallStoreApi;
  resolveUrl(p: string): string;
}

export interface BayController {
  update(bay: Bay): void;
  dispose(): void;
}

type Phase = "idle" | "header" | "ready" | "unavailable" | "error";

export function createBayController(d: BayControllerDeps): BayController {
  const { video, clock, frames, store } = d;
  let bay = d.bay;
  let disposed = false;

  // media
  let ms: MediaSource | null = null;
  let objUrl: string | null = null;
  let sb: SourceBuffer | null = null;
  const appendQ: Uint8Array[] = [];
  let header: Uint8Array | null = null;
  let index: WebmIndex | null = null;
  let total: number | null = null;
  let phase: Phase = "idle";
  let generation = 0; // bumps on reset/jump; stale fetches drop their bytes

  // fetch
  let nextPos = 0;
  let fetchCtl: AbortController | null = null;
  let fetching = false;
  let lastEdgeProbeAt = -Infinity;
  let retryAt: number | null = null;
  let backoffMs = BACKOFF_MIN_MS;
  let lastDetail: string | null = null;
  let throughputLimited = false;
  let slowLane = false;
  let slowReads = 0;

  // sync
  let lastSeekAt = -Infinity;
  let lastControlAt = -Infinity;
  let behindSince: number | null = null;
  let behind = false;
  let lastFrameMediaTime: number | null = null;

  // health
  let health: VideoHealth | null = null;

  const url = () => d.resolveUrl(bay.url);
  const now = () => performance.now();

  function setHealth(state: VideoState, extra: Partial<Omit<VideoHealth, "state" | "since">> = {}) {
    const lagS = extra.lagS ?? null;
    const next: VideoHealth = {
      state,
      since: health && health.state === state ? health.since : now(),
      lagS,
      retryAt: extra.retryAt ?? null,
      resumesAt: extra.resumesAt ?? null,
      detail: extra.detail ?? null,
    };
    const changed =
      !health ||
      health.state !== next.state ||
      health.detail !== next.detail ||
      health.resumesAt !== next.resumesAt ||
      health.retryAt !== next.retryAt ||
      (lagS == null) !== (health.lagS == null) ||
      (lagS != null && health.lagS != null && Math.abs(lagS - health.lagS) > 0.1);
    if (!changed) return;
    if (!health || health.state !== state)
      console.info(
        `[video ${bay.id}] ${health?.state ?? "-"} -> ${state}${next.detail ? ` (${next.detail})` : ""}`,
      );
    health = next;
    // Hide the element when what it holds is not footage for displayT (a gap's preroll
    // frame, the last frame before an outage): the tile's own state UI shows instead.
    try {
      video.style.visibility = HIDDEN_STATES.has(state) ? "hidden" : "";
    } catch {}
    try {
      store.getState().actions.setVideoHealth(bay.id, next);
    } catch (e) {
      console.warn("[video] setVideoHealth failed", e);
    }
  }

  // Media source
  function teardownMedia() {
    generation++;
    fetchCtl?.abort();
    fetchCtl = null;
    fetching = false;
    appendQ.length = 0;
    sb = null;
    if (objUrl) URL.revokeObjectURL(objUrl);
    objUrl = null;
    ms = null;
    try {
      video.removeAttribute("src");
      video.load();
    } catch {}
  }

  function setupMedia() {
    teardownMedia();
    if (typeof MediaSource === "undefined" || !MediaSource.isTypeSupported(MIME)) {
      phase = "error";
      lastDetail = "browser lacks MSE VP9";
      return;
    }
    const gen = generation;
    ms = new MediaSource();
    objUrl = URL.createObjectURL(ms);
    video.src = objUrl;
    ms.addEventListener(
      "sourceopen",
      () => {
        if (gen !== generation || !ms) return;
        try {
          sb = ms.addSourceBuffer(MIME);
          sb.mode = "segments";
          sb.addEventListener("updateend", pumpAppends);
          sb.addEventListener("error", () => console.warn(`[video ${bay.id}] sourcebuffer error`));
          if (header && appendQ[0] !== header) appendQ.unshift(header);
          pumpAppends();
        } catch (e) {
          fail("addSourceBuffer failed: " + String(e));
        }
      },
      { once: true },
    );
  }

  function pumpAppends() {
    if (!sb || sb.updating || !appendQ.length || !ms || ms.readyState !== "open") return;
    const chunk = appendQ.shift()!;
    try {
      sb.appendBuffer(chunk as BufferSource);
    } catch (e) {
      if ((e as DOMException)?.name === "QuotaExceededError") {
        appendQ.unshift(chunk);
        evict(true);
      } else {
        fail("append failed: " + String(e));
      }
    }
  }

  function evict(force = false) {
    if (!sb || sb.updating) return;
    try {
      const b = sb.buffered;
      if (!b.length) return;
      const ct = video.currentTime;
      const cut = ct - (force ? 5 : KEEP_BEHIND_S);
      if (b.start(0) < cut - (force ? 0 : 10)) sb.remove(0, cut);
      else if (force && b.end(b.length - 1) > ct + 10) sb.remove(ct + 10, Infinity);
    } catch {}
  }

  function fail(detail: string) {
    console.warn(`[video ${bay.id}] ${detail}`);
    phase = "error";
    lastDetail = detail;
    retryAt = now() + backoffMs;
    backoffMs = Math.min(BACKOFF_MAX_MS, backoffMs * 2);
    header = null;
    index = null;
    teardownMedia();
  }

  // Jump the feed to the cluster holding file time t (keyframe at or before t).
  function jumpTo(t: number) {
    if (!index) return;
    const pos = clusterFor(index, t);
    generation++;
    fetchCtl?.abort();
    fetchCtl = null;
    fetching = false;
    appendQ.length = 0;
    try {
      if (sb && ms?.readyState === "open") sb.abort();
    } catch {}
    if (header) appendQ.push(header); // parser was reset; re-send the init segment
    nextPos = pos;
    pumpAppends();
  }

  // Fetching
  async function loadHeader() {
    phase = "header";
    const gen = generation;
    const ctl = new AbortController();
    fetchCtl = ctl;
    fetching = true;
    let need = 32 * 1024;
    let buf = new Uint8Array(0);
    try {
      for (let tries = 0; tries < 6; tries++) {
        const parts: Uint8Array[] = [buf];
        const r = await rangeFetch({
          url: url(),
          start: buf.length,
          end: need - 1,
          knownAvailable: 0, // anything past the header may be the live edge
          idleMs: 250,
          slowIdleMs: SLOW_IDLE_MS,
          maxMs: FETCH_MAX_MS,
          signal: ctl.signal,
          onChunk: (c) => parts.push(c),
        });
        if (gen !== generation || disposed) return;
        if (r.status === 503) {
          phase = "unavailable";
          const wait = wait503(r.retryAfter, backoffMs);
          retryAt = now() + wait;
          lastDetail = `HTTP 503, retry in ${Math.round(wait / 1000)} s`;
          if (r.retryAfter == null) backoffMs = Math.min(BACKOFF_MAX_MS, backoffMs * 1.5);
          return;
        }
        if (r.status === 416)
          need = Math.max(buf.length + 1, need); // file shorter than asked
        else if (r.status !== 206 && r.status !== 200) throw new Error(`HTTP ${r.status}`);
        if (r.total != null) total = r.total;
        const merged = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
        let o = 0;
        for (const p of parts) {
          merged.set(p, o);
          o += p.length;
        }
        buf = merged;
        const parsed = parseWebmHeader(buf);
        if (parsed.ok) {
          index = parsed.index;
          header = buf.slice(0, index.firstCluster);
          nextPos = index.firstCluster;
          phase = "ready";
          backoffMs = BACKOFF_MIN_MS;
          retryAt = null;
          lastDetail = null;
          if (!index.cues.length)
            console.warn(
              `[video ${bay.id}] no Cues before clusters: streaming from the start, no seeking`,
            );
          appendQ.push(header);
          pumpAppends();
          return;
        }
        if (parsed.need == null) throw new Error("not a WebM: " + parsed.why);
        need = Math.max(parsed.need, need * 2);
        if (total != null) need = Math.min(need, total);
      }
      throw new Error("header too large");
    } catch (e) {
      if (gen !== generation || disposed || ctl.signal.aborted) return;
      phase = "error";
      lastDetail = (e as Error)?.message ?? "fetch failed";
      retryAt = now() + backoffMs;
      backoffMs = Math.min(BACKOFF_MAX_MS, backoffMs * 2);
    } finally {
      if (fetchCtl === ctl) {
        fetchCtl = null;
        fetching = false;
      }
    }
  }

  function availNow(): number {
    if (!index) return 0;
    // Margin: our site clock can lead the server's by a few ms, and a cluster's keyframe
    // only exists once its frame time has passed.
    const edge = liveFileEdge(bay.segments, clock.siteNow() - KNOWN_MARGIN_S);
    return bytesAvailable(index, edge, total, fileEnd(bay.segments));
  }

  async function fetchMore() {
    if (!index) return;
    const gen = generation;
    const ctl = new AbortController();
    fetchCtl = ctl;
    fetching = true;
    const known = availNow();
    // If the bytes are known to exist, ask for exactly those and the read finishes at once.
    // Otherwise this is a live-edge probe: ask for a chunk and let the idle cut-off return
    // whatever exists right now.
    const limit = known > nextPos + 2048 ? known : nextPos + FETCH_CHUNK;
    const end = Math.min(limit, nextPos + FETCH_CHUNK, total ?? Infinity) - 1;
    if (end < nextPos) {
      fetching = false;
      fetchCtl = null;
      return;
    }
    if (nextPos >= known) lastEdgeProbeAt = now();
    try {
      const r = await rangeFetch({
        url: url(),
        start: nextPos,
        end,
        knownAvailable: known,
        idleMs: EDGE_IDLE_MS,
        slowIdleMs: SLOW_IDLE_MS,
        maxMs: slowLane ? SLOW_LANE_MAX_MS : MAIN_LANE_MAX_MS,
        lane: slowLane ? "slow" : "main",
        signal: ctl.signal,
        onChunk: (c) => {
          if (gen !== generation) return;
          nextPos += c.byteLength;
          appendQ.push(c);
          pumpAppends();
        },
      });
      if (gen !== generation || disposed) return;
      if (r.status === 503) {
        phase = "unavailable";
        const wait = wait503(r.retryAfter, backoffMs);
        retryAt = now() + wait;
        lastDetail = `HTTP 503, retry in ${Math.round(wait / 1000)} s`;
        return;
      }
      if (r.status !== 206 && r.status !== 200) throw new Error(`HTTP ${r.status}`);
      if (r.total != null) total = r.total;
      // Bytes we know exist but still don't have after a full read mean the uplink is the limit.
      throughputLimited = !r.hitEdge && availNow() - nextPos > FETCH_CHUNK / 2;
      // Pick the lane by comparing this read's rate with what the camera needs (file bytes/s).
      const need = total != null ? total / Math.max(1, fileEnd(bay.segments)) : null;
      if (need != null && r.bps != null) {
        const wasSlow = slowLane;
        // Two slow reads in a row before demoting, so one contended read never does.
        if (!slowLane && r.bps < need * SLOW_RATIO && (r.timedOut || throughputLimited))
          slowLane = ++slowReads >= 2;
        else if (!slowLane) slowReads = 0;
        else if (r.bps > need * FAST_RATIO) {
          slowLane = false;
          slowReads = 0;
        }
        if (wasSlow !== slowLane)
          console.info(
            `[video ${bay.id}] ${slowLane ? "slow uplink" : "uplink recovered"}: ${Math.round(r.bps / 1000)} kB/s vs need ${Math.round(need / 1000)} kB/s`,
          );
      }
      backoffMs = BACKOFF_MIN_MS;
      if (phase === "error") phase = "ready";
    } catch (e) {
      if (gen !== generation || disposed || ctl.signal.aborted) return;
      lastDetail = (e as Error)?.message ?? "fetch failed";
      phase = "error";
      retryAt = now() + backoffMs;
      backoffMs = Math.min(BACKOFF_MAX_MS, backoffMs * 2);
    } finally {
      if (fetchCtl === ctl) {
        fetchCtl = null;
        fetching = false;
      }
    }
  }

  function rangeAt(t: number): [number, number] | null {
    try {
      const b = video.buffered;
      for (let i = 0; i < b.length; i++)
        if (b.start(i) - 0.05 <= t && t <= b.end(i)) return [b.start(i), b.end(i)];
    } catch {}
    return null;
  }
  function timeOfPos(pos: number): number {
    if (!index || !index.cues.length) return 0;
    let t = index.cues[0].t;
    for (const c of index.cues) {
      if (c.pos <= pos) t = c.t;
      else break;
    }
    return t;
  }
  function play() {
    if (video.paused) video.play().catch(() => {});
  }
  function pause() {
    if (!video.paused) video.pause();
  }

  // Control loop
  function control(displayT: number) {
    if (disposed) return;
    const t = now();
    if (t - lastControlAt < 1000 / CONTROL_HZ) return;
    lastControlAt = t;
    try {
      controlInner(displayT, t);
    } catch (e) {
      console.warn(`[video ${bay.id}] control error`, e);
    }
  }

  function controlInner(displayT: number, t: number) {
    if (bay.lifecycle === "removed") return;
    if (clock.snapshot().status === "init" || !Number.isFinite(displayT)) {
      setHealth("loading");
      return;
    }
    // (re)start header / media
    if (
      phase === "idle" ||
      ((phase === "unavailable" || phase === "error") &&
        retryAt != null &&
        t >= retryAt &&
        !fetching)
    ) {
      if (!ms) setupMedia();
      if (phase !== "error" || !lastDetail?.startsWith("browser")) {
        retryAt = null;
        if (!header) void loadHeader();
        else phase = "ready";
      }
    }

    const fa = footageAt(bay.segments, displayT);
    let target: number | null = null;
    if (fa.kind === "footage") target = fa.fileT;
    else if (
      (fa.kind === "gap" || fa.kind === "not_started") &&
      fa.resumesAt != null &&
      fa.resumesAt - displayT < PREROLL_S
    )
      target = siteToFile(bay.segments, fa.resumesAt);

    // feed
    if (phase === "ready" && index && sb && target != null) {
      const r = rangeAt(target);
      const posT = timeOfPos(nextPos);
      if (!r && index.cues.length) {
        // A slow uplink (or a fetch in flight) is allowed to trail by up to BEHIND_MAX_LAG_S
        // before we abandon it and jump; otherwise a throttled bay would never finish a cluster.
        const tooFarBack =
          posT < target - (behind || throughputLimited || fetching ? BEHIND_MAX_LAG_S : 1.5);
        const tooFarAhead = posT > target + 2;
        if (tooFarBack || tooFarAhead) {
          if (behind)
            console.info(
              `[video ${bay.id}] behind ${(target - posT).toFixed(1)} s: jumping forward`,
            );
          jumpTo(target);
        }
      }
      const bufEnd = rangeAt(video.currentTime)?.[1] ?? r?.[1] ?? -Infinity;
      const ahead = bufEnd - target;
      const known = availNow();
      const canFetch = !fetching && ahead < AHEAD_TARGET_S && (total == null || nextPos < total);
      // Bytes known to exist make a fetch that completes at once. Otherwise only probe the
      // live edge when the buffer is running short, since a probe holds a socket for
      // EDGE_IDLE_MS.
      if (
        canFetch &&
        (nextPos < known - 2048 ||
          (ahead < EDGE_PROBE_AHEAD_S && t - lastEdgeProbeAt >= EDGE_POLL_MS))
      )
        void fetchMore();
      if (t - lastSeekAt > 2000) evict();
    }

    // state + playback
    if (phase === "unavailable") {
      pause();
      return setHealth("unavailable", { retryAt, detail: lastDetail });
    }
    if (phase === "error") {
      pause();
      return setHealth("error", { retryAt, detail: lastDetail });
    }
    if (fa.kind === "none") {
      pause();
      return setHealth("error", { detail: "no footage segments in manifest" });
    }
    if (fa.kind === "not_started" || fa.kind === "gap") {
      pause();
      behind = false;
      return setHealth(fa.kind, { resumesAt: fa.resumesAt });
    }
    if (fa.kind === "ended") {
      pause();
      return setHealth("ended");
    }
    const want = fa.fileT;
    if (!header || !sb) return setHealth("loading");

    const r = rangeAt(want);
    const ct = video.currentTime;
    if (r) {
      if (behind) {
        behind = false;
        behindSince = null;
      }
      const drift = ct - want;
      const sinceSeek = t - lastSeekAt;
      if (Math.abs(drift) > SEEK_THRESHOLD_S || !rangeAt(ct)) {
        if (sinceSeek > SEEK_MIN_INTERVAL_MS || Math.abs(drift) > HUGE_JUMP_S || !rangeAt(ct)) {
          video.currentTime = want;
          video.playbackRate = 1;
          lastSeekAt = t;
        }
      } else if (Math.abs(drift) > NUDGE_DEADBAND_S) {
        video.playbackRate = Math.min(1.2, Math.max(0.85, 1 - drift * NUDGE_GAIN));
      } else if (video.playbackRate !== 1) {
        video.playbackRate = 1;
      }
      play();
      // Live while the presented frame keeps up; a short starve at the edge is "buffering".
      const shown =
        lastFrameMediaTime != null ? fileToSite(bay.segments, lastFrameMediaTime) : null;
      if (shown == null) return setHealth("loading");
      if (displayT - shown > BUFFERING_LAG_S)
        return setHealth(health?.state === "loading" ? "loading" : "buffering");
      return setHealth("live");
    }

    // No footage buffered at want.
    const shownSite =
      lastFrameMediaTime != null ? fileToSite(bay.segments, lastFrameMediaTime) : null;
    const lag = shownSite != null ? Math.max(0, displayT - shownSite) : null;
    if (throughputLimited) {
      if (behindSince == null) behindSince = t;
      if (t - behindSince > BEHIND_ENTER_MS) behind = true;
    } else {
      behindSince = null;
      behind = false;
    }
    if (behind) {
      // Slow uplink: play what we have at normal speed and report how far behind it is.
      video.playbackRate = 1;
      // Play the newest buffered range at or before want. After a forward jump that's a
      // later range than the one the playhead is in.
      try {
        const b = video.buffered;
        for (let i = b.length - 1; i >= 0; i--)
          if (b.start(i) <= want) {
            if (ct < b.start(i) - 0.01 || ct > b.end(i)) {
              video.currentTime = b.start(i);
              lastSeekAt = t;
            }
            break;
          }
      } catch {}
      play();
      return setHealth("behind", {
        lagS: lag != null ? Math.round(lag * 10) / 10 : null,
        detail: "slow uplink",
      });
    }
    // At the live edge or just jumped: wait for bytes.
    return setHealth(lastFrameMediaTime == null ? "loading" : "buffering");
  }

  // Presented frames
  type RVFC = (cb: (now: number, meta: { mediaTime: number }) => void) => number;
  const rvfc = (
    video as unknown as { requestVideoFrameCallback?: RVFC }
  ).requestVideoFrameCallback?.bind(video);
  let rvfcHandle = 0;
  function onFrame(nowMs: number, meta: { mediaTime: number }) {
    if (disposed) return;
    try {
      lastFrameMediaTime = meta.mediaTime;
      const siteT = fileToSite(bay.segments, meta.mediaTime);
      if (siteT != null)
        frames.publish({ bay: bay.id, siteT, mediaTime: meta.mediaTime, presentedAt: nowMs });
    } catch (e) {
      console.warn("[video] frame publish failed", e);
    }
    rvfcHandle = rvfc ? rvfc(onFrame) : 0;
  }
  const onTimeUpdate = () => {
    // fallback where requestVideoFrameCallback is missing
    if (rvfc || disposed) return;
    onFrame(performance.now(), { mediaTime: video.currentTime });
  };
  const onMediaError = () => {
    if (disposed) return;
    fail(`media error ${video.error?.code ?? "?"}: ${video.error?.message ?? ""}`);
  };

  video.muted = true;
  video.playsInline = true;
  video.preload = "auto";
  video.addEventListener("error", onMediaError);
  video.addEventListener("timeupdate", onTimeUpdate);
  if (rvfc) rvfcHandle = rvfc(onFrame);
  setHealth("loading");
  const offTick = clock.onTick(control);
  // A /manifest answer means the site server is reachable again, so a bay stuck in a long
  // error backoff (it grew while the server was down) retries now instead of up to 10 s later.
  const offManifest = clock.onManifest(() => {
    if (phase === "error" && retryAt != null && retryAt - now() > BACKOFF_MIN_MS) {
      retryAt = now();
      backoffMs = BACKOFF_MIN_MS;
    }
  });

  return {
    update(next) {
      const urlChanged = next.url !== bay.url;
      bay = next;
      if (bay.lifecycle === "removed") {
        teardownMedia();
        header = null;
        index = null;
        phase = "idle";
        frames.clear(bay.id);
        setHealth("removed");
        return;
      }
      if (urlChanged) {
        header = null;
        index = null;
        phase = "idle";
        teardownMedia();
      }
    },
    dispose() {
      disposed = true;
      offManifest();
      offTick();
      video.removeEventListener("error", onMediaError);
      video.removeEventListener("timeupdate", onTimeUpdate);
      try {
        (
          video as unknown as { cancelVideoFrameCallback?: (h: number) => void }
        ).cancelVideoFrameCallback?.(rvfcHandle);
      } catch {}
      teardownMedia();
    },
  };
}
