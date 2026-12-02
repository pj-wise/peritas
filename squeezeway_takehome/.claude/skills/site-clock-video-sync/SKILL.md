---
name: site-clock-video-sync
description: Site clock from the server, one shared display delay, segment mapping, and keeping every bay's <video> on the same site time through 503s, slow uplinks, gaps, restarts and added or removed bays. Use for anything under wall/src/lib/clock, wall/src/lib/video or BayVideo.tsx.
---

# Site clock and video sync

Graders read the burned-in stamp off every tile at the same instant. Pass = all bays show the same site time, equal to `siteNow - DELAY`.

## 1. Site clock (`lib/clock/`)

- Anchor on the server, never on `Date.now()`:
  ```
  a = performance.now(); m = await fetch('/manifest', {cache:'no-store'}); b = performance.now()
  serverAtB ≈ m.server_time_ms + (b - a) / 2
  siteNow() = (serverAtB + (performance.now() - b) - m.t0_ms) / 1000
  ```
- Resync every ~5 s (the same poll also detects bay changes). Keep the lowest-RTT sample of the last few.
- **No jumps:** correction < 1 s → slew over ~1 s; ≥ 1 s → re-anchor (log it).
- `t0_ms` changed → new session → emit `sessionReset` (the store wipes its state). Same `t0_ms` after a gap → the server restarted with `--t0`: keep going.
- Manifest fetch failures → keep ticking on the last anchor, report `unreachable` after ~3 failures, keep retrying with backoff.
- Expose `siteNow()`, `displayT()`, `DELAY`, `status`. Grep the finished code: `Date.now()` must not feed site time.

## 2. Display delay

- One constant, `DELAY`, the same for every bay. Start at **0.75 s**: det latency max 0.5 s plus burst slack plus a frame. Revisit with RECON's p99. It also keeps playback off the live edge, where reads stall.
- A single master rAF loop computes `displayT` once per frame and publishes it. Tiles never compute their own time.
- Log the decision: operators gain boxes on the right frame and a steady wall, and lose ~¾ s of liveness, which nobody walking past can perceive.

## 3. Segment mapping (`lib/video/segments.ts`, pure, unit-tested)

- `siteToFile(segments, T)`: find `site_t ≤ T < site_t + duration` → `file_t + (T - site_t)`; otherwise `null` (gap).
- `fileToSite(segments, mediaTime)`: the inverse, for the presented frame.
- Don't assume segments are sorted, or that there is exactly one.
- Also return the next segment start, so the tile can pre-seek a little before footage resumes.

## 4. Per-tile sync controller (`lib/video/`)

Each tile has one `<video muted playsInline preload="auto">`, with `src` taken from the manifest `url` (never built from the id). A control loop runs at ~5–10 Hz off the master clock:

- `want = siteToFile(displayT)`. `null` → pause, state **gap** ("No footage for this period").
- Measure the actual position with `requestVideoFrameCallback` `metadata.mediaTime`; fall back to `currentTime`.
- `drift = actual - want`:
  - `|drift| > 0.5 s` → hard seek to `want`, rate-limited to one per second per tile unless the jump is huge.
  - `0.04–0.5 s` → `playbackRate = clamp(1 - drift * k, 0.85, 1.2)`.
  - otherwise → rate 1.
- Publish `presentedFrame = { bay, siteT: fileToSite(mediaTime), mediaTime }` on every rVFC callback. The overlay draws boxes for exactly this frame.
- States (UI shows them; debounce ~1 s before showing a warn state): `loading`, `live`, `buffering`, `behind` (with lag seconds), `unavailable` (retrying), `gap`, `ended`, `error`, `removed`.

## 5. Faults

- **503 at start:** the video element just errors and can't read headers. Probe with `fetch(url, {headers:{Range:'bytes=0-0'}})`, read the status and `Retry-After`, then re-set `src` (`?r=<n>` cache-buster; the server ignores the query string). Back off 2 s → 10 s max. State `unavailable · retrying`.
- **Slow uplink** (`throttle_bps` below the bitrate): the bay cannot hold real time. Never let it show stale frames as if they were current. Either (a) hold its last frame dimmed with a `Behind 4.2 s` badge, or (b) periodically jump it to `want` so what it shows is right, accepting freezes between jumps. Pick using RECON's numbers and log it. The other bays must be unaffected.
- **Stall at the live edge:** if `displayT` is right but the buffer ends just short, that's `buffering`, not an error.
- **Server restart:** videos error or stall → same retry path. When the clock is `ok` again, re-seek to `want`.
- **Removed bay:** `video.removeAttribute('src'); video.load()` to free the connection. **Added bay:** mount the tile, which syncs straight to `want`.
- **Session past the end of footage:** state `ended`. The wall still shows counts.

## 6. Connection limit: verify early

Chromium allows 6 HTTP/1.1 connections per host. Live range requests stay open while waiting for footage, and SSE stays open too. With 6+ bays, open the Network panel: if a bay or `/events` sits in "Stalled/Queueing", this is why. Options, in order of preference: reduce held connections (no extra probes running, abort probes promptly), or MSE with bounded `fetch` ranges + AbortController per bay. Log what you found, whatever it is.

## Exit check

Two tiles side by side in Chromium show the same burned-in time (±1 frame), equal to `siteNow - DELAY`. That holds through reload, a 503 bay, a throttled bay (flagged, others in step), a server restart with `--t0`, and a bay added mid-session. Unit tests cover `segments.ts`.
