<!-- TODO(PJ): draft from PROPOSED decisions; delete any you reject (list in docs/STATUS.md) -->

# Notes

## What I Built

- Every bay shows the same site moment, `siteNow − 1.0 s`: one delay for every bay (`DISPLAY_DELAY_S`), on a site clock anchored to the server.
- Video is MSE, not `<video src>`. Each bay reads WebM header and Cues once, then bounded range reads (≤ 128 KB) of bytes that already exist. All reads go through a page-wide 3-slot limiter, plus 1 slot for slow cameras. Reads finish instead of hanging at the live edge, so SSE and `/manifest` always get a socket. Site time maps to file time through segments. No player library.
- Boxes: model-input (letterboxed) coordinates are mapped onto the displayed frame and matched to the _presented_ frame on `t` (never `frame_idx`), within 1.5× the bay's measured det cadence. They're drawn on a canvas clipped below the stamp strip.
- Counts: SSE backfills from `since=-1`, then reconnects from the last seq (no loss, no duplicates). A pure reducer counts a cup when model = `v1` and the effective verdict (greatest `decided_at`) ≠ void. Counts sit in `[data-bay][data-count]`, removed bays included.
- Per-bay pills (colour + icon + word): Live, Behind N s, No footage · resumes, Camera down, Detector late, Removed. Plus stream status and a skipped-record count.
- Two views of one page, picked by width and switchable (choice remembered). **Wall** (≥ 1600 px): big counts, troubled bays named in the status line with tinted tile headers, a short feed, a full-screen button for the wall display. **Desk**: sizes, open/void, pour ids, a settle table you can click (filters the feed to that bay) and download as CSV, and a shadow-model box toggle.
- A server outage is one red banner ("counts frozen as of mm:ss") with quiet "Offline" tiles, not six camera faults; everything recovers on its own, and cameras retry the moment `/manifest` answers again.

## Decisions Where The Brief Was Silent

- **Display delay → 1.0 s.** At 0.5 s the buffer ahead of the shown frame was always under 0.5 s, and byte estimates lag the live edge by up to 0.43 s. Healthy bays dipped 4–8 frames (129/172 samples within ±1 frame). At 1.0 s it was 199/203 within ±1, all within ±2, spread max 1.6 frames. Dets are p99 0.249 s, so boxes land either way. One second behind is invisible to a passer-by. I did not stretch the delay to cover bay2's 4 s stall: that would make the whole wall stale all the time for one rare event.
- **Slow uplink → the bay plays its own footage behind, labelled "Behind N s", and jumps to the newest keyframe at 6 s behind.** It gets its own 1-slot fetch lane, and healthy reads are cut at 1.2 s. The operator sees real footage that is clearly late, never a frozen tile posing as live, and one bad uplink never makes the other bays stutter.
- **Removed bay → it leaves the grid (others keep their order) and moves to a "Removed" strip with its count and the time it went.** It stays in the total and the settle table, and it is rebuilt from the backfill after a reload. The host is paid on cups already poured: a vanishing count looks like lost money.
- **Two sources for bay changes (`/manifest`, `stream_added/removed`) → diff against the previous manifest, not the store.** A bay that a record removed stays removed while the manifest still lists it. A bay never flickers live/removed while the two disagree for one poll.
- **Malformed record → drop the whole record and count it per bay ("n bad records skipped"), no toasts.** Boxes up to 1% past the model or letterbox edge are clamped. The latest valid det for a (bay, model, t) replaces earlier ones. Junk never moves a count or flashes a box, and real detector rounding (229 boxes, ≤ 1.5 px over) never loses one.
- **Unknown box class → kept, drawn neutral with its label.** A strange label is harmless. Dropping the cup boxes in the same record is not.
- **Impossible times → malformed.** That covers negative, reversed or non-finite pour times, and any record timed more than 5 s in the future. A device clock that says "before the session" or "next century" is broken. Paying on it, or letting it pin a verdict or mask a detector stall, is worse than flagging it for the desk.
- **When counts change → when the pour/verdict arrives, not delayed to match the video.** The count is the business number and should never trail what the site knows.
- **Counting edges.** On a duplicate pour id the first copy wins. Relabel size applies only while the relabel is effective. Pours on removed or unknown bays still count under that id. The feed marks late-arriving older verdicts as `superseded` and status flips as "changed mind". This matches my independent oracle, and the feed explains why a count dropped or came back.
- **Missed/late detections.** If a frame has no det, or has an empty det between boxed ones, the last boxes hold ≤ 120 ms, then nothing is drawn. Newest det > 1 s behind the shown frame → "Detector late"; the video keeps playing. Blinking boxes read as a fault, a stale box in the wrong place is worse than none, and the pill says the detector is behind, not that the cup vanished.
- **Shadow model (`model != v1`) → never counted, boxes hidden.** Its separate schema is parsed and skipped cleanly, and the overlay can draw it in `--det-shadow` (a `showShadow` prop, not exposed in the UI yet). The wall shows what is billed, and bay6 would read 17 instead of 8.
- **Pour inside a footage gap → counted, marked "no footage" in the feed.** It matches the desk, and the marker explains why nobody saw the cup (checked on screen: only `p-bay3-002` carries it).
- **Reload / restart → refill from `since=-1` and rebuild.** On a new `t0` the wall clears counts but keeps the last known bays on screen. Counts after a reload equal counts without one, and the wall never blanks for a poll.
- **Stamp strip → nothing drawn in the top max(26 px, 4%) of the frame.** Boxes are cut at the line, and labels move inside the box. The stamp is always readable, and a cut box still reads as "cup at the top edge".
- **Health noise → a pill must see a worse state for 1 s before it changes, and Live again for 1.5 s before it recovers; SSE "down" after 5 s without an open.** Planned drops don't flicker, and a pill that flickers trains people to ignore it.
- **No footage at display time (not started, gap, 503, error) → hide the video and say why and when it resumes.** 503s get Retry-After and a 2 → 10 s backoff. The next segment is prefetched 2.5 s early. The wall never shows a frame from the wrong time as "now".
- **Feed → wall view shows the last 8 events, without shadow or superseded entries; desk view shows 60 with ids.** From 3 m: "what just changed the numbers". At the desk: "why".
- **Tile crash → per-tile error boundary, "Display fault · recovering", remount after 5 s.** One labelled bay beats a white page, and nobody has to touch the wall.

- **Server outage → one banner, tiles "Offline", counts dimmed; cameras retry as soon as the server answers.** Six red "Video error" tiles would send the operator to check six cameras that are fine, and frozen numbers must not look live.
- **Trouble from 3 m → the tile header turns red/amber and the status line names the bay ("bay5 · Camera down").** A pill alone can't be read across the room; gaps and "ended" are grey because nothing is wrong.
- **Settling → click a bay to see only its events; CSV of the settle table.** "Why does bay3 say 8" and "send me the numbers" are the two questions at the desk.

## What I Found In The Recording

- **bay2 detector stall:** no bay2 dets arrive from arr 36.143 to 40.000. Then 44 backlogged dets (t 36.0–39.44, seq 3913–4012) flush within 0.5 s, up to 4.355 s late. Elsewhere dets are p99 0.249 s and max 0.25 s, with 22–25% out of `t` order. The wall shows "Detector late" and keeps the video running.
- **5 malformed lines:** 1490 (truncated JSON), 3232 (`conf "n/a"`), 4685 (`bbox null`), 5832 (bbox `[-40,10,900,400]`), 7078 (`cls "straw"`). The four parseable ones arrive at `arr == t`, _before_ the genuine det for the same frame, so "first per frame wins" would draw junk. The wall skips 4; the genuine det replaces the 5th.
- **Shadow `v2-shadow` on bay6:** a different schema (`objects/label/score/box_xyxy`), byte-identical v1 boxes 0.300 s later, and 9 pours shifted by +0.1 s.
- **Gaps:** bay2 (25 fps) has no footage before 3.2 s. bay3 has none for 20–28 s, and its file is contiguous (file 20.0 → site 28.0). `p-bay3-002` (t 23.227–27.31) lies wholly inside that gap with zero dets, yet got `ok` (seq 3814), so it counts.
- **`frame_idx` is file-relative**, so it's wrong as site time on all of bay2 and on bay3 after 28 s.
- **208 primary boxes enter the 26 px stamp strip** (the cup slides top-right). The stamp is machine-readable (`101` + bay index + 16-bit file frame + parity), and I decoded it for every sync measurement.
- **Faults:** SSE drops every 25 s, and bay5 returns 503 until 6 s (header included). There are no throttles, adds/removes or multi-verdict pours, so those paths and the `decided_at` trap could only be tested on synthetic recordings, which I built.
- **Connection limit (found while building):** HTTP/1.1 server. In Chromium, 9 native `<video>` + SSE gave 3 bays that never loaded, **0 SSE events and 0 manifest polls**, so counts would freeze. This is why the video uses MSE.
- Truth: bay1 7 · bay2 8 · bay3 8 · bay4 7 · bay5 6 · bay6 8 (44).

## How I Know It's Right

- **Independent oracle** (`tools/groundtruth.mjs`): counts from `events.jsonl` (final and at any arrival time), written separately from the wall's reducer. I hand-checked bay1 and bay5.
- **120 vitest cases:** parser, reducer, segments, letterbox geometry. They include a full train_01 replay equal to the oracle at the end and at reloads 30/45/80 s, and reload-with-churn on every synthetic recording.
- **Playwright drills on the built export:** train_01 plus 5 synthetic recordings (renamed ids; nasty verdict order/duplicates/junk; churn with add/remove/503/throttle/7 s SSE drops; 9 bays; throttled bay).
  - Counts: 360/360 per recording, including reloads mid-run and after the end, and a page opened at 345 s. The one deliberate miss is a bay on the nasty recording, off by 1 because of the negative-time pour.
  - Sync is read from decoded stamps against `siteNow − delay`. train_01: every bay within ±2 frames in 100% of samples, spread p90 1.8. Churn: healthy bays within ±1 in 55/55 beside a throttled bay.
  - Restart: server killed and restarted with `--t0`. It recovered without a reload, counts stayed exact, and bays stayed within ±2 frames.
  - 10-minute run: heap flat at ~12 MB. 0 page errors across all runs. A clean `rm -rf node_modules .next out` rebuild passed.

## What I Changed Outside The Page

- **Sidebar:** collapsed to icons by default, because the full sidebar is ~13% of a 1920 wall for nav nobody uses from 3 m. "Squeezway" → "Squeezeway". "Wall" is now the active item (it was "Bays"). "desk" → "Desk".
- **Top bar:** the site picker shows the site from `/manifest`. The starter hardcoded three sites and called every recording "Westfield Mall".
- **Tokens/components:** none added (`globals.css` untouched; unknown classes use `--muted-foreground`).
- **Packages:** `zustand`, a store with a vanilla API: the event engine and video write outside React, and a count change re-renders one tile. `vitest` (dev). Playwright lives only in `tools/qa`, not `wall/`.
- **QA hooks:** `window.__wall` (read-only runtime handle for reading the clock), `?delay=<s>` (clamped 0.2–3, to measure sync), `?fixture=<scenario>` (canned states, no server). None change default behaviour. TODO(PJ): keep or strip these for hand-in.

## What I Would Do Next

1. **Check boxes frame by frame during det bursts and dropouts.** QA checked detector state there, not box placement. Boxes on the cup are confirmed by screenshots only.
2. **Long run with long footage.** The 10-minute run had only 90 s of live video, so buffer eviction and the limiter haven't been soaked.
3. **Sub-frame offsets.** bay5 sits ~0.5 frame ahead after its 503, and bay1 ~1 frame ahead after a restart (within ±2). 25 fps bays read ~0.4–0.7 frame behind because of 60 Hz vsync. I'd re-anchor a bay to the clock after it recovers.
4. **Firefox/Safari.** Only Chromium is tested.
5. **Settle table export** (CSV) for the desk.
6. **Re-measure the delay on hidden-style recordings with bigger keyframes.** If needed, it's one constant.
7. The dev-only lab page I used for video sync is gone; `tools/qa` replaces it.

## Time Spent

TODO(PJ)
