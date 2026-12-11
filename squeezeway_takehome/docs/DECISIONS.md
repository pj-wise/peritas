# Decisions

Every judgment call, one entry each. Agents write PROPOSED; PJ changes to CONFIRMED or REJECTED. Only CONFIRMED entries go into NOTES.md.

Format:

```
## D-000 Title — PROPOSED
Situation:
Choice:
Operator reason:
Owner: · Evidence:
```

## D-001 Display delay 0.5 s — SUPERSEDED by D-205 (1.0 s)

Situation: primary detections arrive 0.05–0.25 s after their frame (p99 0.249 s, max 0.25 s on every bay; brief allows up to 0.5 s). Footage exists only up to now. One bay2 stall delivers dets up to 4.36 s late (arr 36.1–40.0).
Choice: every bay shows site time `siteNow − 0.5 s` (one shared constant). Don't stretch the delay to cover stalls.
Operator reason: boxes land on the right frame for essentially all detections, and half a second behind feels live to someone walking past. Covering the rare 4 s stall would make the whole wall visibly stale all the time.
Owner: video-sync-engineer · Evidence: RECON.md "Det latency" table; tools/out/train_01-recon.json latency.perBayModel

## D-002 Malformed records: drop whole record, clamp near-edge boxes, latest valid det per frame wins — PROPOSED

Situation: 5 malformed lines (seq 1490 truncated JSON; 3232 conf "n/a"; 4685 bbox null; 5832 bbox [-40,10,900,400]; 7078 cls "straw"). The 4 parseable ones arrive at arr == t and _before_ the genuine det for the same frame. 229 genuine boxes overshoot the 320² edge or the letterbox content by ≤1.5 model px.
Choice: a record that fails validation (any field or any box) is dropped whole and counted per bay ("n records dropped" in bay health, never a toast storm). Boxes within 1% of model_input past an edge are clamped to the content area. For a given (bay, model, t) the latest valid record replaces earlier ones.
Operator reason: one bad record never moves a count or flashes a wrong box. The drop counter tells the operator a device is sending junk without crying wolf over edge rounding.
Owner: stream-engineer (validation), overlay-engineer (clamp) · Evidence: RECON.md "Malformed records"

## D-003 Nothing drawn over the frame-stamp strip — PROPOSED

Situation: the strip is 26 frame px tall at both 640x360 and 360x640 (fixed px, not a fraction). 208 primary boxes in train_01 reach into it as the cup slides to the top-right corner. The burned-in "bayN site SS.SSs" text sits just below it.
Choice: the overlay clips every box and label to below the strip. Keep-out height = measured once per stream at runtime (scan top rows of the first decoded frame for the pink band via a same-origin canvas). Fallback = max(26 px, 8% of frame height) if the scan fails. Labels go inside the box's bottom edge, not above it.
Operator reason: graders and operators both read the stamp. A box clipped at the strip still reads as "cup at the top edge".
Owner: overlay-engineer · Evidence: RECON.md "Video" (strip), tools/out/train_01-recon.json stripOverlap

## D-004 Primary model v1; shadow never counted, hidden by default — PROPOSED

Situation: bay6 carries `v2-shadow` dets (alternate schema `objects/label/score/track_id/box_xyxy`, exact copies of v1 boxes 0.3 s later) and 9 shadow pours. Defaults: "model != v1" is shadow. Counting shadow would make bay6 = 17 instead of 8.
Choice: primary = "v1" in one named constant (from the Defaults). Shadow pours are not counted, and appear in the feed only as a muted "shadow" line if at all. Shadow boxes are not drawn by default. The validator recognises the alternate schema and skips it without error.
Operator reason: the wall shows what is billed. Doubled late boxes on one bay would look like a fault.
Owner: stream-engineer, overlay-engineer · Evidence: RECON.md Summary 3, ground-truth naive.shadowCounted

## D-005 Det-to-frame matching within one det cadence — PROPOSED

Situation: the detector runs on every 2nd frame (0.067 s at 30 fps, 0.08 s at 25 fps), so half the displayed frames have no det of their own. Dets arrive out of t order (22–25%). frame_idx is file-relative, and fps is nominal.
Choice: for displayed site time T, draw the det with the greatest `t ≤ T` (matched on `t`, never frame_idx) if `T − t ≤` that bay's observed det cadence × 1.5 (fall back to 2/fps). Otherwise draw nothing.
Operator reason: boxes stay glued to the cup without flicker, and when the detector is late or silent the wall shows no box instead of a stale one in the wrong place.
Owner: overlay-engineer · Evidence: RECON.md Events (cadence, frame_idx)

## D-006 Counts change on record arrival — PROPOSED

Situation: pours arrive 0.11–0.77 s after t_end and verdicts 0.54–3.48 s after decided_at. The video runs DELAY behind.
Choice: the count updates the moment the pour or verdict record arrives, not delayed by DELAY. Ground truth (`tools/groundtruth.mjs` timeline) is timed the same way.
Operator reason: the count is the business number and should never be behind what the site knows. Half a second against the video is imperceptible.
Owner: stream-engineer · Evidence: RECON.md Ground truth (timeline)

## D-007 Pours inside a footage gap still count, flagged in the feed — PROPOSED

Situation: p-bay3-002 (t 23.227–27.31) lies entirely in bay3's 20–28 s footage gap, with no dets, yet the desk marked it `ok`.
Choice: count it (the rule depends only on model + verdict). The feed shows it with a "no footage" marker.
Operator reason: the count matches the desk. The marker explains why nobody saw that cup on screen.
Owner: stream-engineer / wall-ui-designer · Evidence: RECON.md Summary 8

## D-008 "Detector late" health state — PROPOSED

Situation: bay2 receives no dets from arr 36.1 to 40.0 while its camera keeps streaming, then a backlog flushes.
Choice: if a bay has footage at the displayed time but its newest primary det is more than 1 s older than the displayed time, the bay health shows "detector late" (--warn). It clears on the next det. Video is never paused for it.
Operator reason: the operator learns the boxes are missing because the detector is behind, not because the cup vanished.
Owner: wall-ui-designer · Evidence: RECON.md Events (stall)

## D-301 Hold the last boxes ≤ 120 ms when a frame has no det — PROPOSED

Situation: the detector runs every 2nd frame; jitter, rounding of `t` and the odd missed det leave frames with no match under D-005.
Choice: if the presented frame has no matching det, keep drawing the previously matched boxes for up to 120 ms (`HOLD_MS`, presentedAt-based), then draw nothing. D-005 matching itself: greatest t ≤ T within 1.5× the bay's observed cadence (median of the last 16 det spacings, fallback 2/fps), or a det up to 0.5× cadence _after_ T (t is rounded to ms); the nearer wins, ties to the earlier.
Operator reason: a few frames of slightly stale boxes read as steady; flashing boxes read as a fault. 120 ms is short enough that a stall never leaves a ghost box behind.
Owner: overlay-engineer · Evidence: RECON.md Events (cadence 0.067/0.08 s); wall/src/lib/overlay/match.ts

## D-302 Stamp keep-out = max(26 frame px, 4% of frame height), no runtime scan — PROPOSED

Situation: D-003 proposed a runtime pixel scan with a fallback. The strip is 26 frame px at both 640x360 and 360x640 (fixed px). A scan needs a same-origin canvas readback per stream and adds failure modes for little gain.
Choice: keep-out = max(`STRIP_MIN_FRAME_PX` 26, `STRIP_FRACTION` 0.04 × frame height) in frame px, named constants in geometry.ts. All boxes and labels are clipped (canvas clip rect) to below it; boxes reaching into it are cut at the line, not dropped. Labels sit above the box unless that enters the keep-out, then inside the box's bottom edge. Runtime scan skipped.
Operator reason: the stamp is never covered; a box cut at the strip still reads as "cup at the top edge". The 4% term covers a bigger frame whose stamp may scale with it.
Owner: overlay-engineer · Evidence: RECON.md Video (strip); tools/out/frames/train_01-bay1-t11.867-overlay.png (boxes cut at the line)

## D-303 Detector health computed by the overlay on a 500 ms interval — PROPOSED

Situation: D-008 needs a per-bay detector state; rVFC callbacks stop when there is no footage, so a frame-driven check would freeze.
Choice: each DetectionOverlay runs a 500 ms interval: unknown if the video state is not live/buffering/behind or no frame has been presented; else lag = presented siteT − max(newest primary det t, start of the current footage segment); lag > 1 s → late, > 5 s → silent, else ok. Measuring from the segment start means a camera returning from a footage gap is not instantly "silent". The store is written only when the state changes. Same tick prunes dets > 10 s behind the presented frame.
Operator reason: bay2's 4 s stall shows "Detector late", not "silent"; health updates even when no frames arrive, without a re-render per frame.
Owner: overlay-engineer · Evidence: RECON.md stall (bay2 36–40 s); wall/src/lib/overlay/health.ts

## D-304 Overlay drawing: colours, unknown classes, label size — PROPOSED

Situation: tokens exist for cup, hand, shadow and label background; a hidden recording may send other classes; labels must read at 3 m on 1920x1080 yet not swamp 1366x768.
Choice: 2 CSS px stroke (× devicePixelRatio via canvas transform). cup → --det-cup, hand → --det-hand, any other class → --muted-foreground (no new token). Label `cls conf%` in the box colour on --label-bg; font = 5.5% of the displayed frame's short side, clamped 12–26 px. Tokens read once per mount via getComputedStyle. In the fixture runtime the overlay draws nothing.
Operator reason: unknown classes are visible but deliberately quiet; label size scales with the tile, so the same code reads from across the room and up close.
Owner: overlay-engineer · Evidence: wall/src/components/wall/DetectionOverlay.tsx

## D-305 Shadow boxes behind a `showShadow` prop — PROPOSED

Situation: D-004 hides shadow boxes by default; the desk view may want them.
Choice: `<DetectionOverlay bay showShadow />` additionally draws every non-primary model in the buffer, matched by the same rule, in --det-shadow with the model id in the label. Default false.
Operator reason: comparison is available where someone asks for it, the wall never shows doubled late boxes.
Owner: overlay-engineer (prop), wall-ui-designer (the toggle)

## D-101 Bay diff is against the previous /manifest, not the store — PROPOSED

Situation: bays change through two channels: the /manifest poll and stream_added/stream_removed records. RECON: server.js changes /manifest from faults but never emits the records; hidden recordings may carry records without the manifest changing (or both).
Choice: an id missing from this manifest but present in the previous one is marked removed (removedAt = siteNow, counts kept); an id new to this manifest is appended (or revived if it was removed). A bay removed by a stream_removed record stays removed while the manifest keeps listing it; it comes back on stream_added or when the manifest drops and re-lists it. First manifest: addedAt null. stream_added on an active bay refreshes its spec silently. Records are dated by their `t` if present, else siteNow at apply time (a backfilled stream_added gets the reload time).
Operator reason: a bay never flickers between removed and live because two sources disagree for a poll interval; removed bays keep their paid-for count.
Owner: stream-engineer · Evidence: RECON.md Faults table ("added/removed"), store tests

## D-102 Session reset keeps the site's bays, wipes everything else — PROPOSED

Situation: on t0 change the clock fires onSessionReset → events.resync() → store.reset(). Whether the new manifest is applied before or after the reset is up to callback order.
Choice: reset() wipes counts, feed, health, bays, then re-applies the last manifest it saw as a first manifest (addedAt null). Counts rebuild from since=-1.
Operator reason: the wall never goes blank for a manifest poll interval after a server restart.
Owner: stream-engineer · Evidence: reducer.test.ts "reset wipes counts…"

## D-103 Counting details: first pour wins, relabel size only while relabel is effective, pours after removal count — PROPOSED

Situation: the brief leaves a few edges open; tools/groundtruth.mjs (reading A) picks one answer for each.
Choice: duplicate pour id → first copy wins, conflicting copies logged to console. Size = effective verdict's size if it is a relabel, else the pour's own size (an "ok" decided after a relabel restores the reported size, as groundtruth does). Pours for a removed or not-yet-known bay are counted under that bay id. Verdict feed items: `superseded` when an earlier-decided verdict arrives late; `changedMind` when the new effective verdict differs in status (or relabel size) from the previous effective one. Verdicts that arrive before their pour get their bay filled in when the pour lands.
Operator reason: same numbers as the independent ground truth; the feed explains why a count went down or back up.
Owner: stream-engineer · Evidence: replay.test.ts (train_01 final + timeline at 30/45/80), reducer.test.ts

## D-104a (lead amendment to D-104) Unfamiliar box classes are kept, drawn neutral — PROPOSED

Situation: D-104 dropped a det record if any box class wasn't cup/hand. Hidden recordings may add a class; dropping the record would also drop its cup boxes. The one train_01 case (seq 7078 "straw") is injected junk that the genuine det for the same frame replaces anyway (D-002).
Choice: any non-empty class string is valid; the overlay draws unfamiliar classes in --muted-foreground with their label (D-304).
Operator reason: an unexpected label on screen is visible and harmless; silently missing cup boxes is not.
Owner: lead · Evidence: RECON.md malformed table; parse.test.ts

## D-104 Box validation: classes from the brief, 1% edge tolerance against model_input — PROPOSED (class rule amended by D-104a)

Situation: injected junk includes cls "straw", conf "n/a", bbox null and bbox [-40,10,900,400]; genuine boxes overshoot by ≤1.5 px on 320.
Choice: a box must have cls ∈ {cup, hand} (the brief's classes), conf a finite number in [0,1], track a finite number, bbox 4 finite numbers with x2>x1, y2>y1, within 1% of model_input past any edge; inside that tolerance it is clamped to the model edge (StreamHealth.droppedBoxes counts the clamps). Any bad box drops the whole record (D-002). Before the first manifest no bounds check is possible, so only geometry is checked. Pours/verdicts need non-negative finite times; relabel needs a size.
Operator reason: device junk never draws a box; real detector rounding never loses one.
Owner: stream-engineer · Evidence: parse.test.ts, RECON.md Malformed records

## D-105 Stream health thresholds — PROPOSED

Situation: planned drops reconnect within ~0.5 s; a dead server leaves EventSource retrying or CLOSED.
Choice: status "reconnecting" on any error; "down" after 5 s without an open (whether the browser retries itself or we recreate on CLOSED with since=lastSeq and 0.5→5 s backoff). "backfilling" after the first open until a flush applies fewer than 50 records. Store updates are batched per requestAnimationFrame with a 100 ms timer fallback (hidden tab).
Operator reason: the status is accurate; the UI's ~2 s debounce hides planned drops.
Owner: stream-engineer · Evidence: client.test.ts

## D-201 Video over MSE with bounded range fetches through one shared limiter (3 slots) — PROPOSED

Situation: server.js is HTTP/1.1; Chromium allows 6 sockets per host; a range read past a camera's live edge stays open waiting for footage. Measured in headless Chromium with 9 native `<video src>` + an EventSource + /manifest polling every 2 s (tools/recordings/vs-9bay): 6 videos played, 3 never loaded (readyState 0 for 15 s), the EventSource received **0 events** and /manifest polling completed **0** times. Hidden recordings with more bays would freeze counts.
Choice: each bay is a `<video>` fed by Media Source Extensions (`video/webm; codecs="vp9"`). The bay fetches the header (bytes before the first cluster, always served) to get the init segment and the Cues (file time -> cluster byte offset), then bytes in ranges of at most 128 KB. Every video fetch goes through one page-wide limiter of 3 concurrent fetches, leaving sockets for SSE, /manifest and anything else. Ranges are sized to bytes we know exist (live edge from the site clock, interpolated between cue positions, minus 0.1 s), so they complete at once; only when a bay's buffer is under 0.4 s does it probe the edge, and a probe that goes quiet for 70 ms past the known bytes is aborted with whatever arrived. Jumps (reload, re-sync, gap preroll) start at the keyframe cluster from the Cues. Media time stays file time (no timestampOffset); buffer older than 30 s is evicted. No player library.
Operator reason: every bay and the event stream keep flowing however many cameras the site has. Same 9-bay test with MSE: all 9 bays live and in step (spread ≤ 1 frame), SSE delivering ~100 records/s throughout.
Owner: video-sync-engineer · Evidence: native test above; MSE 9-bay stamp reads in this entry's run (cam-a..cam-i within -1.4..0 frames of siteNow − 0.5 s at site 58 s and 62 s)

## D-202 Display delay stays 0.5 s — SUPERSEDED by D-205

Situation: with MSE + the shared limiter, footage for `siteNow − delay` must be fetched and appended before it is shown. Linear byte interpolation inside a cluster under-estimates available bytes by up to 0.43 s of footage (keyframe front-loaded; measured over train_01 bay1/bay4), so edge probes cover the rest.
Choice: keep DELAY = 0.5 s (lib/boot DISPLAY_DELAY_S). Measured: 6 bays (train_01) and 9 bays (synthetic) hold the stamp within ±1.5 frames of siteNow − 0.5 s, with occasional sub-second "buffering" at the edge that recovers in step. If hidden recordings have much larger keyframes relative to their clusters, 0.75 s is the fallback (one constant).
Operator reason: the wall stays within half a second of live, boxes land on the right frame (det p99 0.25 s), and every bay shows the same moment.
Owner: video-sync-engineer · Evidence: sync runs on :8790/:8791 (lab page stamp decode)

## D-203 Slow uplink: play behind with a lag badge, jump forward at 6 s behind — PROPOSED

Situation: a camera whose uplink is below its bitrate (throttle_bps < ~60–74 kB/s here) cannot hold real time; at 40 kB/s against ~72 kB/s it falls ~0.8 s behind per second. Jumping to `want` every time would never finish downloading a cluster before it is obsolete, so the bay would show nothing.
Choice: when bytes known to exist pile up faster than the bay can fetch them for > 1.5 s, the bay goes `behind`: it plays the footage it has at normal speed, reports `lagS` (presented frame vs displayT) and the UI shows "Behind N s" (dimmed). Once it trails by 6 s, it abandons the old position and jumps to the keyframe at `want`, so the lag stays bounded (measured 2.7–6 s). The bay holds at most one of the 3 fetch slots; the other bays are unaffected.
Operator reason: the operator sees real footage of that bay, clearly labelled as late, instead of a frozen or blank tile, and never mistakes it for live.
Owner: video-sync-engineer · Evidence: tools/recordings/vs-throttle (bay6 throttle 40000 B/s): bay6 `behind` lag 2.7–5.2 s with jumps at 6.1 s; bays 1–5 stayed within ±2 frames

## D-204 Video states and when a tile shows nothing — PROPOSED

Situation: the contract's VideoState set; a contiguous file plays straight from one segment's end into the next segment's first frame, and a stalled stream leaves its last frame up.
Choice: `not_started`/`gap`/`ended` pause the video and hide the element (the tile's state UI shows; `resumesAt` from the segments); the next segment's keyframe is prefetched 2.5 s before it starts so the bay rejoins in step. `unavailable` (503): probe via the range fetch, honour Retry-After, back off 2 s → 10 s. `error` (network/media): same backoff, element hidden; recovers without reload when the server is back (same t0 carries on). `buffering`: footage at displayT not yet here or presented frame > 0.25 s behind. `removed`: fetches aborted, MediaSource detached (connection freed). Health is written only on state change or lagS moving > 0.1 s.
Operator reason: a tile never shows a frame from the wrong time as if it were now; every non-live state says why.
Owner: video-sync-engineer · Evidence: fresh-start run: bay2 not_started → live at 3.2 s in step; bay5 unavailable (503) → live in step; bay3 gap 20–28 s → live in step; server killed at ~12 s and restarted with --t0: all bays error → live in step within ~3 s, no reload

## D-301a (lead) An empty detection between boxed ones is a miss, covered by the hold — PROPOSED

Situation: the detector sometimes emits a det with no boxes for one frame mid-sequence (e.g. bay6 t 47.467 between cup dets at 0.90 and 0.55). Drawing it literally makes the cup box blink.
Choice: an empty det that follows a det with boxes is treated like a missing det: the previous boxes hold for at most 120 ms (D-301), then clear.
Operator reason: a box that blinks on a cup that never moved reads as a fault; 120 ms of hold on a cup is invisible, and a cup that really leaves clears within ~4 frames.
Owner: lead (overlay) · Evidence: events.jsonl bay6 v1 t 47.2–47.8; CP3 screenshot tools/qa/shots/cp3-1920-2.png

## D-106 (lead) A pour with negative or impossible times is malformed, not counted — PROPOSED

Situation: QA's nasty-events recording has a pour with t_start −5, t_end −2 (before site time zero). The wall's parser drops it; groundtruth.mjs counts it. The counting rule only looks at model and verdict, so the brief doesn't settle it.
Choice: pours with negative, non-finite or reversed (t_end < t_start) times are dropped as malformed and show in "bad records skipped" on the desk view.
Operator reason: a device reporting a pour from before the session started has a broken clock; paying the host on a cup nobody can see or verify is worse than flagging it for the desk to chase.
Owner: lead / stream-engineer · Evidence: docs/QA.md nasty-events n2 (wall 1 below oracle, by design)

## D-401 (lead, UI) Wall view vs desk view, picked by width, switchable — PROPOSED

Situation: the same page is read at 1920x1080 from 3 m and at 1366x768 up close.
Choice: below 1600 px wide the page opens in desk view (size breakdown, unreviewed/void per bay, pour ids in the feed, settle table, skipped-record count); otherwise wall view (big counts, short feed). A button switches; the choice is remembered per browser.
Operator reason: the wall shows only what reads from across the room; the laptop shows what you need to settle the day, without a second page to find.
Owner: lead · Evidence: tools/qa/shots/cp3b-1920-0.png, cp3b-1366-0.png

## D-402 (lead, UI) Health pills are debounced: trouble shows after 1 s, recovery after 1.5 s — PROPOSED

Situation: planned SSE drops every 25 s, live-edge stalls and seeks produce sub-second blips.
Choice: a worse state must hold 1 s before the pill changes; a return to Live must hold 1.5 s. Pills always carry colour + icon + word ("Camera down", "Behind 4.2 s", "No footage", "Detector late").
Operator reason: a pill that flickers trains people to ignore it; a second's delay on a real fault costs nothing.
Owner: lead

## D-403 (lead, UI) Removed bays leave the grid but keep their count on screen — PROPOSED

Situation: bays can be removed mid-session; the host is paid on cups already poured.
Choice: a removed bay drops out of the video grid (no reshuffle of the others' order) and appears in a "Removed" strip under the grid with its count (`data-bay`/`data-count`) and removal time; it stays in the settle table and the site total.
Operator reason: dead tiles waste wall space, but a count that disappears looks like lost money.
Owner: lead

## D-404 (lead, UI) Wall feed shows only what moves a count or needs attention — PROPOSED

Situation: the feed mixes cups, verdicts, shadow pours, superseded verdicts and camera events.
Choice: wall view shows the last 8 events without shadow pours and superseded verdicts; desk view shows the last 60, all kinds, with pour ids. Count changes flash orange when one is added and red when a void takes one away.
Operator reason: from 3 m the feed answers "what just happened to the numbers"; the desk view answers "why".
Owner: lead

## D-405 (lead, UI) A bay that crashes rendering shows a fault card and retries itself — PROPOSED

Situation: a bad record or bug in one tile must not take the wall down (brief).
Choice: every tile sits in its own error boundary; on error it shows "Display fault · recovering" and remounts after 5 s.
Operator reason: one blank bay with a clear label beats a white page; the retry means no one has to touch the wall.
Owner: lead · Evidence: during integration a selector bug crashed tiles and the boundaries contained it per tile (STATUS CP3)

## D-107 Bays known only from the backlog are kept as removed placeholders — PROPOSED

Situation: a wall reloaded after a bay left /manifest (QA F1, churn: c2 removed at 40 s) got that bay's pours in the backfill but had no Bay for them, so the tile and its cups vanished and the total was short. Same when faults.json removes a bay with no stream_removed record.
Choice: after each batch (once a manifest has been applied), any bay id with pours but no Bay becomes a placeholder: lifecycle "removed", url "", 16x9, segments [], appended in order. A stream_removed for an unknown bay creates the same placeholder with removedAt = the record's t (else null), and a later stream_removed fills in a missing removedAt. A later manifest or stream_added that lists the id revives it with the real spec. The first manifest renumbers the grid to manifest order first, so a backfill that lands before it can't scramble the order. A primary/site change in the store triggers a recount flush.
Operator reason: a bay's paid-for cups never disappear on reload, and the total matches the desk.
Owner: stream-engineer · Evidence: reload.test.ts (every tools/recordings/* with churn, vs groundtruth.mjs), reducer.test.ts placeholder cases

## D-205 Display delay raised to 1.0 s (supersedes D-001/D-202) — PROPOSED

Situation: QA's in-page stamp probe at DELAY 0.5 s found healthy bays dipping 4–8 frames whenever they went "buffering". Cause: at 0.5 s the buffer ahead of the shown frame is always < 0.5 s, and byte estimates inside a cluster lag the real live edge by up to 0.43 s (keyframe front-loaded), so every bay constantly probes the live edge and briefly starves.
Choice: DISPLAY_DELAY_S = 1.0 (lib/boot.ts; `?delay=<s>` overrides it, clamped 0.2–3, for measurement only).
Measured (QA probe, 35 samples at 1 s): train_01 at 0.5 s: 129/172 within ±1 frame, spread p90 6, max 8. Same at 1.0 s: **199/203 (98%) within ±1, all within ±2, spread p90 1.0, max 1.6**; median offset −0.4 to −0.5 (the probe reads −1..0 when perfect, so no constant lead is needed). Churn healthy bays at 1.0 s: c1/c4/c5/late-1 35/35 and 13/13 within ±1, c3 18/19.
Operator reason: every bay shows the same moment with no visible stalls; one second behind live is still invisible to someone walking past, and boxes stay right (det p99 0.25 s, bay2's 4 s stall is unchanged either way).
Owner: video-sync-engineer · Evidence: tools/qa/run.mjs drills on :8801/:8802 (this entry)

## D-206 Slow bays get their own fetch lane; healthy reads are time-bounded — PROPOSED

Situation: in tools/recordings/churn the throttled camera (c6, 35 kB/s) held one of the 3 shared fetch slots for seconds at a time, and the other bays dipped 4–11 frames about every 10 s.
Choice: a read in the shared lane is cut after 1.2 s (bytes kept). A bay whose reads come in below 1.2× its own file bitrate twice in a row moves to a separate 1-slot "slow" lane (reads ≤ 2.5 s); it moves back when a read beats 2× its bitrate. At most 3 + 1 video sockets, which still leaves 2 of Chromium's 6 for SSE and /manifest.
Operator reason: one camera on a bad uplink is flagged "Behind" on its own tile and never makes the healthy bays stutter.
Owner: video-sync-engineer · Evidence: churn at 1.0 s before the lane (QA run): healthy-bay dips 4–11 frames; after: c1 35/35, c4 35/35, c5 35/35, late-1 13/13 within ±1 frame, c6 `behind` 2.2–5.7 s

## D-108 (lead) Records timed in the future are malformed — PROPOSED

Situation: QA's nasty recording carries a det with t = 1e300. It parsed (finite number) and, because the detector-health check uses the newest det ever seen, bay n4 read "detector ok" through a 4 s detector stall. The same hole would let a verdict with a far-future decided_at beat every real later decision.
Choice: a record whose own time (det t, pour t_end, verdict decided_at) is more than 5 s past site time now is dropped and counted as a skipped record; any time beyond 30 days is rejected outright by the parser (covers the moment before the clock is anchored); the overlay also ignores dets more than 5 s ahead of the frame on screen when judging detector health.
Operator reason: nothing can be decided or detected in the future; one corrupt timestamp must not freeze a bay's verdicts or hide a stalled detector.
Owner: lead (events, overlay) · Evidence: tools/recordings/nasty-events n4 at site 60–64 s; reducer.test.ts / parse.test.ts D-108 cases

## D-406 (lead, UI) A server outage is one alarm, not six camera faults — PROPOSED

Situation: with the site server down, every camera request fails, so each tile went red "Video error" and the status line listed all of them; the counts silently froze. Planned SSE drops recover in < 1 s.
Choice: once the event stream has been away ≥ 3 s (or the clock reports unreachable), a full-width red banner says "Site server unreachable · reconnecting — counts frozen as of mm:ss"; tiles go quiet grey "Offline", counts dim, boxes are removed. Everything clears on its own when the server returns.
Operator reason: the operator learns the one thing that is wrong and that the numbers on screen are not live; six red tiles would send them to check six cameras that are fine.
Owner: lead · Evidence: server kill/restart drill, screenshots in the session (feat-down / feat-back)

## D-407 (lead) Cameras retry as soon as the server answers again — PROPOSED

Situation: during an outage each bay's retry backoff grows to 10 s, so after the server returned one bay stayed on "Video error" for 7+ s.
Choice: a successful /manifest poll resets the backoff of any bay in error and retries it at once.
Operator reason: the wall recovers as one; no single bay lingers broken after the cause is gone.
Owner: lead (in video-sync-engineer's bayController.ts) · Evidence: restart drill, all bays live and in step 7 s after restart

## D-408 (lead, UI) Wall view names the bays in trouble; tiles carry a tinted header — PROPOSED

Situation: from 3 m a small pill is not enough to tell which bay is in trouble (brief §8: "can you tell a healthy bay from one in trouble").
Choice: a troubled tile gets a red/amber header band and ring; the status line names up to 3 troubled bays ("bay5 · Camera down"), settles for 1 s before changing, and says "All 6 bays live" in green only when that's true. Gaps/not started/ended are neutral, not trouble. Bay names are larger (up to 2.4 rem). Tiles are sized to the picture, so no black bands.
Operator reason: someone walking past sees which bay and why, without reading pills.
Owner: lead

## D-409 (lead, UI) Desk tools for settling the day — PROPOSED

Situation: the person at the laptop needs to check one bay's history and hand the numbers on.
Choice: click a bay (tile name or settle row) to filter the feed to it; "CSV" downloads the settle table (per bay incl. removed, with void/relabel/no-verdict/size columns and a total, stamped with site and site time); a switch draws the shadow model's boxes in --det-shadow for comparison (never counted). Wall view gets a full-screen button that shows the wall content alone for the wall display.
Operator reason: settling is "why does bay3 say 8" and "send me the numbers"; both are one click. The shadow toggle is for whoever is judging the second model, so it stays off the wall.
Owner: lead

## D-410 (lead, dev only) "Restart day" button through a helper, never in a grader's build — PROPOSED

Situation: PJ wants to replay the recording from the wall. Site time is server.js's clock, which we may not edit and the graders run unmodified, so the browser alone cannot restart a day.
Choice: `tools/dev/site-control.mjs` runs server.js as a child and offers POST /restart on :8766 (kills it, starts it again without --t0, answers once /manifest is back). The header shows "Restart day" (click, then confirm within 4 s) only when a control URL is set: `NEXT_PUBLIC_SITE_CONTROL` in `.env.development.local` (read by `next dev`, not by `next build`) or `?control=<url|1>` on the page. After a restart the page reloads, since a new day brings a new clock and a new event sequence.
Operator reason: none; this is for PJ's demos and QA. Graders' builds never render it and never make the request (no console noise).
Owner: lead · Evidence: tools/qa/restart-button.mjs (button shows, asks to confirm, t0 changes, page reloads); built out/ contains no control URL

## D-411 (lead, UI) No product shell around the wall — PROPOSED

Situation: the starter's sidebar (Bays, Desk, Reports, Settings) and top bar (a one-item site picker, an "Operator" menu with Profile/Sign out) linked to nothing and took 56 px of height and 48 px of width from the cameras.
Choice: removed both. The wall's own header carries a brand mark, "Squeezeway", the site id from /manifest, then small-caps-labelled stats (Cups today · Bays · Showing site time) and the controls. Supersedes the shell parts of D-401 and the "navbar shows the site id" note in QA.md.
Operator reason: a wall display has nowhere to navigate; every pixel goes to cameras and counts. The site id is still on screen.
Owner: lead

## D-412 (lead, UI) Tiles fill the screen; spare space is black around the picture — PROPOSED

Situation: tiles sized exactly to the 16:9 picture (D-408) left ~140 px of empty page under the grid at 1920x1080, which read as unfinished.
Choice: the grid still picks columns × rows that maximise the picture; each tile is exactly as wide as its 16:9 picture (so every feed fills its tile edge to edge and all feeds match) and as tall as its row, so spare height becomes black above and below the picture, like a monitor bezel; spare width centres the grid. (First cut stretched tiles to the full column too, which left 16:9 feeds in side bars at some window sizes.) The frame stays whole and uncropped and the stamp strip uncovered. Replaces D-408's "no black bands" clause. On windows with width to spare (tall or narrow: 1440x900, 1713x1315) the count moves to a column beside the picture instead of a footer under it, so the footer's height goes to the picture (+16% picture area at 1713x1315); BayGrid picks whichever layout gives the bigger picture. Also: the count no longer flashes a coloured box: the digits glow orange for a new cup and turn red for a void; the feed, settle table and tile footers use the header's small-caps label style; the wall feed shows up to 14 rows.
Operator reason: the wall looks intentional from 3 m, with no dead strip, and the counts never sit on stray boxes.
Owner: lead · Evidence: tools/qa/shots/final-{wall,desk}-{1920x1080,1366x768}.png (6 tiles, 6 data-counts, no horizontal scroll, 0 errors)

## D-413 (lead, UI) Visual system: navy panels, caps labels, extra-bold numbers — PROPOSED

Situation: PJ found the wall unpolished and pointed at the style of their own trading dashboard as the reference.
Choice: tokens in globals.css move from the starter's neutral greys to deep navy surfaces (--background #080b12, --card #0f141d, --border #1e2735) plus a new --inset well colour (stat boxes, video letterbox, chips); status colours become mint/amber/salmon (--ok #5fd8a0, --warn #f2c14e, --bad #f2727f). One `caps` utility (bold, uppercase, 0.1em tracking, muted) labels every stat, tile footer, panel and table head. Numbers are extra-bold with tight tracking. The header is one bordered strip of divided stat cells with the clock in an inset box; Wall/Desk is a pill segmented control (new components/ui/segmented.tsx); tiles, feed and settle table are bordered rounded-2xl panels; desk tile footers show sizes, voids, open verdicts and shadow pours as chips. Detection overlay colours are unchanged.
Operator reason: one consistent visual language reads as a finished product; bigger, bolder numbers and clearer status colours carry better from 3 m.
Owner: lead · Evidence: tools/qa/shots/final-*.png, fixture-one-503.png; feed-sizes.mjs passes at 6 viewports

## D-414 (lead) A camera's Retry-After wins over our backoff — PROPOSED

Situation: bay5 answers 503 until 6 s with Retry-After. The wall waited max(Retry-After, its own growing backoff 2 → 3 → 5 s), so its last failed try was at 4.9 s and the next at 9.4 s: bay5 stayed dark 3.5 s after its camera was back.
Choice: when a 503 carries a Retry-After, wait exactly that (floor 0.5 s, cap 10 s) and don't grow the backoff; without one, our backoff as before (`wait503` in bayController.ts).
Operator reason: the camera knows when it will be ready; the bay comes back when the camera does, not seconds later. The floor and cap keep a bad header from hammering or stalling.
Owner: lead (in video-sync-engineer's bayController.ts) · Evidence: tools/qa/health-trace.mjs — bay5 live at 6.4 s (was 9.8 s); retry.test.ts

## D-415 (lead, UI) Header live count and trouble names settle together — PROPOSED

Situation: the header's "N of M live" updated at once while the named trouble ("bay5 · Camera down") waited 1 s, so for ~0.6 s it read "6 of 6 live · bay5 · Camera down" in red. The 1 s settle also froze on an old message if the value kept changing. The tile drew "Connecting" over a picture that was already live.
Choice: count and names settle as one value (1 s), and any change lands within 3 s at most. The tile's centred status card shows only when there is no live picture.
Operator reason: the wall never contradicts itself, and a status card never hides the footage it describes.
Owner: lead · Evidence: health-trace.mjs (header and tile agree at every sample)

## Contract changes

(Requests to change `wall/src/lib/contracts.ts` or another owner's files.)

- **C-301 (overlay-engineer) `DetBufferRegistry.notePresented(bay, siteT)`** and `DetBuffer.list(model)` / `models()`. `createDetRegistry()` returns `OverlayDetRegistry` (lib/overlay/detBuffers.ts), a superset of the contract, so boot.ts needs no change. The overlay calls `notePresented` on every presented frame; `feed()` counts a det as late when its t ≤ the last presented siteT for that bay. `list/models` give the overlay the sorted per-model dets for the D-005 cadence estimate and shadow drawing. The overlay duck-types these (falls back to the contract's `match()`), so the fixture registry still works. Request: add them to the contract interfaces. — ACCEPTED by lead (contracts.ts updated)

## Packages and tokens added

(Name · why.)

- zustand 5 · tiny store with a vanilla API: the event engine and video controllers write to it outside React, components subscribe to narrow slices so a count change re-renders one tile, not the wall. — lead
- vitest 4 (dev) · unit tests for the counting reducer, parser, segment mapping and letterbox geometry; no browser needed. — lead
- poppler, ffmpeg (brew, dev machine only, not in wall/) · reading the brief, probing the webm files and grabbing frames for recon. — lead/recon

## Changes outside the page (sidebar, top bar, theme)

(What · why.)

- Sidebar starts collapsed to icons (`SidebarProvider defaultOpen={false}` in layout.tsx) · on a 1920 wall the full sidebar takes ~13% of the width for navigation nobody uses from 3 m; the toggle still opens it. — lead
- "Squeezway" → "Squeezeway" in the sidebar header · typo in the product name. — lead
- Nav: "Wall" is the active item (was "Bays"), "desk" → "Desk" · the wrong page was highlighted; casing. — lead
- Site picker now shows the site from /manifest (single entry, disabled until known) · the starter hardcoded three sites and labelled every recording "Westfield Mall", wrong on any other site. — lead
- `window.__wall` (read-only runtime handle) on the live page · lets Playwright QA read the site clock to check stamps against siteNow − delay; no behaviour change. — lead
