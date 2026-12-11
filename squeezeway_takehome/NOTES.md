# Notes

## What I Built

- Every bay shows the same site moment, `siteNow - 1.0 s`. There's one delay for every bay (`DISPLAY_DELAY_S`), on a site clock anchored to the server.
- Video is MSE, not `<video src>`. Each bay reads the WebM header and Cues once, then does bounded range reads (up to 128 KB) of bytes that already exist. All reads go through a page-wide 3-slot limiter, plus 1 slot for slow cameras. Reads finish instead of hanging at the live edge, so SSE and `/manifest` always get a socket. Site time maps to file time through segments. No player library.
- Boxes: model-input (letterboxed) coordinates are mapped onto the displayed frame and matched to the _presented_ frame on `t` (never `frame_idx`), within 1.5x the bay's measured det cadence. They're drawn on a canvas clipped below the stamp strip.
- Counts: SSE backfills from `since=-1`, then reconnects from the last seq, so nothing is lost or duplicated. A pure reducer counts a cup when the model is `v1` and the effective verdict (greatest `decided_at`) isn't void. Counts sit in `[data-bay][data-count]`, removed bays included.
- Per-bay pills (colour, icon and word): Live, Behind N s, No footage (with when it resumes), Camera down, Detector late, Removed. Plus stream status and a skipped-record count.
- Two views of one page, picked by width and switchable (the choice is remembered). **Wall** (1600 px and up): big counts, troubled bays named in the status line with tinted tile borders, a short feed, and a full-screen button for the wall display. **Desk**: sizes, open/void, pour ids, a settle table you can click (it filters the feed to that bay) and download as CSV, and a toggle for shadow-model boxes.
- A server outage is one red banner ("counts frozen as of mm:ss") with quiet "Offline" tiles, not six camera faults. Everything recovers on its own, and cameras retry the moment `/manifest` answers again.

## Decisions Where The Brief Was Silent

- **Display delay: 1.0 s.** At 0.5 s the buffer ahead of the shown frame was always under 0.5 s, and byte estimates lag the live edge by up to 0.43 s. Healthy bays dipped 4-8 frames (129/172 samples within ±1 frame). At 1.0 s it was 199/203 within ±1, all within ±2, with a max spread of 1.6 frames. Dets are p99 0.249 s, so boxes land either way, and one second behind is invisible to someone walking past. I didn't stretch the delay to cover bay2's 4 s stall: that would make the whole wall stale all the time for one rare event.
- **Slow uplink: the bay plays its own footage behind, labelled "Behind N s", and jumps to the newest keyframe once it's 6 s behind.** It gets its own 1-slot fetch lane, and healthy reads are cut at 1.2 s. The operator sees real footage that's clearly late, never a frozen tile posing as live, and one bad uplink never makes the other bays stutter.
- **Removed bay: it leaves the grid (the others keep their order) and moves to a "Removed" strip with its count and the time it went.** It stays in the total and the settle table, and it's rebuilt from the backfill after a reload. The host is paid on cups already poured, and a vanishing count looks like lost money.
- **Two sources for bay changes (`/manifest` and `stream_added/removed`): I diff against the previous manifest, not the store.** A bay that a record removed stays removed while the manifest still lists it, so a bay never flickers between live and removed while the two disagree for a poll.
- **Malformed records are dropped whole and counted per bay ("n bad records skipped"), no toasts.** Boxes up to 1% past the model or letterbox edge are clamped. The latest valid det for a (bay, model, t) replaces earlier ones. Junk never moves a count or flashes a box, and real detector rounding (229 boxes, at most 1.5 px over) never loses one.
- **Unknown box classes are kept and drawn neutral with their label.** A strange label is harmless; dropping the cup boxes in the same record isn't.
- **Impossible times count as malformed.** That covers negative, reversed or non-finite pour times, and any record timed more than 5 s in the future. A device clock that says "before the session" or "next century" is broken, and paying on it, or letting it pin a verdict or mask a detector stall, is worse than flagging it for the desk.
- **Counts change when the pour or verdict arrives, not delayed to match the video.** The count is the business number and shouldn't trail what the site knows.
- **Counting edges.** On a duplicate pour id the first copy wins. A relabelled size applies only while the relabel is effective. Pours on removed or unknown bays still count under that id. The feed marks late-arriving older verdicts as `superseded` and status flips as "changed mind". This matches my independent oracle, and the feed explains why a count dropped or came back.
- **Missed or late detections.** If a frame has no det, or has an empty det between boxed ones, the last boxes hold for up to 120 ms, then nothing is drawn. If the newest det is more than 1 s behind the shown frame the pill says "Detector late" and the video keeps playing. Blinking boxes read as a fault, a stale box in the wrong place is worse than none, and the pill says the detector is behind, not that the cup vanished.
- **Shadow model (`model != v1`) is never counted, and its boxes are hidden by default.** Its separate schema is parsed cleanly, and the desk view has a switch to draw its boxes in `--det-shadow`. The wall shows what's billed; counting it would make bay6 read 17 instead of 8.
- **A pour inside a footage gap is counted and marked "no footage" in the feed.** It matches the desk, and the marker explains why nobody saw the cup (checked on screen: only `p-bay3-002` carries it).
- **Reload or restart: refill from `since=-1` and rebuild.** On a new `t0` the wall clears counts but keeps the last known bays on screen. Counts after a reload equal counts without one, and the wall never blanks for a poll.
- **Stamp strip: nothing is drawn in the top max(26 px, 4%) of the frame.** Boxes are cut at the line and labels move inside the box. The stamp is always readable, and a cut box still reads as "cup at the top edge".
- **Health noise: a pill has to see a worse state for 1 s before it changes, and Live again for 1.5 s before it recovers. SSE counts as down after 5 s without an open.** Planned drops don't flicker, and a pill that flickers trains people to ignore it. The header's "N of M live" line settles the same way, so it never disagrees with the tiles.
- **No footage at display time (not started, gap, 503, error): hide the video and say why and when it resumes.** 503s honour Retry-After, with a 0.5-10 s backoff when there isn't one. The next segment is prefetched 2.5 s early. The wall never shows a frame from the wrong time as "now".
- **Feed: the wall view shows the latest events without shadow or superseded entries; the desk view shows 60 with ids.** From 3 m the question is "what just changed the numbers". At the desk it's "why".
- **Tile crash: a per-tile error boundary shows "Display fault, recovering" and remounts after 5 s.** One labelled bay beats a white page, and nobody has to touch the wall.
- **Server outage: one banner, tiles "Offline", counts dimmed, and cameras retry as soon as the server answers.** Six red "Video error" tiles would send the operator to check six cameras that are fine, and frozen numbers mustn't look live.
- **Trouble from 3 m: the tile border turns red or amber and the status line names the bay ("bay5 · Camera down").** A pill alone can't be read across the room. Gaps and "ended" stay grey because nothing is wrong.
- **Settling: click a bay to see only its events, and export the settle table as CSV.** "Why does bay3 say 8?" and "send me the numbers" are the two questions at the desk.
- **Layout: tiles are sized to the picture, not the column.** The grid tries each column count and picks the one with the biggest feeds. When there's spare width, the count moves beside the video instead of under it. Bay4 is a portrait camera (360x640), so it's shown whole and narrow rather than cropped or stretched.

## What I Found In The Recording

- **bay2 detector stall:** no bay2 dets arrive from arr 36.143 to 40.000. Then 44 backlogged dets (t 36.0-39.44, seq 3913-4012) flush within 0.5 s, up to 4.355 s late. Elsewhere dets are p99 0.249 s and max 0.25 s, with 22-25% out of `t` order. The wall shows "Detector late" and keeps the video running.
- **5 malformed lines:** 1490 (truncated JSON), 3232 (`conf "n/a"`), 4685 (`bbox null`), 5832 (bbox `[-40,10,900,400]`), 7078 (`cls "straw"`). The four parseable ones arrive at `arr == t`, _before_ the genuine det for the same frame, so "first per frame wins" would draw junk. The wall skips 4, and the genuine det replaces the 5th.
- **Shadow `v2-shadow` on bay6:** a different schema (`objects/label/score/box_xyxy`), byte-identical v1 boxes 0.300 s later, and 9 pours shifted by +0.1 s.
- **Gaps:** bay2 (25 fps) has no footage before 3.2 s. bay3 has none for 20-28 s, and its file is contiguous (file 20.0 maps to site 28.0). `p-bay3-002` (t 23.227-27.31) lies wholly inside that gap with zero dets, yet got `ok` (seq 3814), so it counts.
- **`frame_idx` is file-relative**, so it's wrong as site time on all of bay2 and on bay3 after 28 s.
- **208 primary boxes enter the 26 px stamp strip** (the cup slides top-right). The stamp is machine-readable (`101` + bay index + 16-bit file frame + parity), and I decoded it for every sync measurement.
- **Faults:** SSE drops every 25 s, and bay5 returns 503 until 6 s (header included). There are no throttles, adds/removes or multi-verdict pours, so those paths and the `decided_at` trap could only be tested on synthetic recordings, which I built.
- **Connection limit (found while building):** the server is HTTP/1.1. In Chromium, 9 native `<video>` elements plus SSE left 3 bays that never loaded, **0 SSE events and 0 manifest polls**, so counts would freeze. That's why the video uses MSE.
- Truth: bay1 7, bay2 8, bay3 8, bay4 7, bay5 6, bay6 8 (44 total).

## How I Know It's Right

- **Independent oracle** (`tools/groundtruth.mjs`): counts from `events.jsonl` (final and at any arrival time), written separately from the wall's reducer. I hand-checked bay1 and bay5.
- **121 vitest cases:** parser, reducer, segments, letterbox geometry, retry timing. They include a full train_01 replay that matches the oracle at the end and at reloads at 30/45/80 s, and reload-with-churn on every synthetic recording.
- **Playwright drills on the built export:** train_01 plus 5 synthetic recordings (renamed ids; nasty verdict order/duplicates/junk; churn with add/remove/503/throttle/7 s SSE drops; 9 bays; a throttled bay).
  - Counts: 360/360 per recording, including reloads mid-run and after the end, and a page opened at 345 s. The one deliberate miss is a bay on the nasty recording, off by 1 because of the negative-time pour.
  - Sync is read from decoded stamps against `siteNow - delay`. On train_01 every bay was within ±2 frames in 100% of samples, spread p90 1.8. On churn, healthy bays stayed within ±1 in 55/55 samples next to a throttled bay.
  - Restart: server killed and restarted with `--t0`. It recovered without a reload, counts stayed exact, and bays stayed within ±2 frames.
  - 10-minute run: heap flat at ~12 MB. 0 page errors across all runs. A clean `rm -rf node_modules .next out` rebuild passed.
  - Layout: checked at 7 window sizes in both views for equal feed sizes, no scrolling and no letterboxing inside tiles.

## What I Changed Outside The Page

- **Shell:** I removed the starter sidebar and top bar. On a wall nobody navigates from 3 m, and they took space from the feeds. The site name, clock, status and view switch now live in one header strip. The starter also hardcoded three sites and called every recording "Westfield Mall"; the header shows the site from `/manifest`.
- **Tokens and components:** retuned the dark palette (navy panels, softer ok/warn/bad), added an `--inset` surface token, a `caps` text utility for labels, and a small `Segmented` control for the Wall/Desk switch.
- **Packages:** `zustand`, a store with a vanilla API, because the event engine and video write outside React and a count change should re-render one tile. `vitest` and `prettier` (dev). Playwright lives only in `tools/qa`, not `wall/`.
- **QA hooks:** `window.__wall` (a read-only runtime handle for reading the clock), `?delay=<s>` (clamped 0.2-3, to measure sync), `?fixture=<scenario>` (canned states, no server), and a "Restart day" button that only appears when a local dev helper is configured. None of them change default behaviour.

## What I Would Do Next

1. **Check boxes frame by frame during det bursts and dropouts.** QA checked detector state there, not box placement. Boxes on the cup are confirmed by screenshots only.
2. **Long run with long footage.** The 10-minute run had only 90 s of live video, so buffer eviction and the limiter haven't been soaked.
3. **Sub-frame offsets.** bay5 sits ~0.5 frame ahead after its 503, and bay1 ~1 frame ahead after a restart (within ±2). 25 fps bays read ~0.4-0.7 frame behind because of 60 Hz vsync. I'd re-anchor a bay to the clock after it recovers.
4. **Firefox/Safari.** Only Chromium is tested.
5. **Re-measure the delay on longer recordings with bigger keyframes.** If it needs changing, it's one constant.
6. **Smooth the confidence numbers on boxes.** They jump between frames (bay1 swings 56-97%). A short display-only average per tracked object would read calmer without touching counts.

## Time Spent

TODO
