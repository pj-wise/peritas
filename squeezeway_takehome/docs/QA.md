# QA — fault drills against the built wall (wall/out, HEAD at CP3)

Run by `qa-fault-tester`, Chromium headless shell (Playwright 1.65, `--autoplay-policy=no-user-gesture-required`), each recording on its own `server.js` (ports 8801–8812). Logs: `tools/qa/shots/run-*.log`, `longrun.log`.

## Tools
- `tools/qa/probe.mjs` — reads in ONE JS tick: `__wall.clock.siteNow()`, delay, every `[data-bay][data-count]`, store state, and the top 30 rows of every `<video>` drawn to a canvas at native size; stamps decoded in Node (cells resampled at `vw/(26k)`, so portrait 360 px decodes too) → file frame / fps → site t via segments.
- `tools/qa/run.mjs` — counts vs truth timeline + sync distribution, with `--reloadAt`, `--shotAt`, `--skip`.
- `tools/qa/restart.mjs` (kill server, 5 s, restart `--t0`), `tools/qa/longrun.mjs` (heap, live timeouts/intervals, rAF rate, DOM size every 30 s), `tools/qa/viewports.mjs`, `tools/qa/no-hardcode.sh`.
- `tools/qa/make-recording.mjs renamed|nasty-events|churn` → `tools/recordings/<name>`; truths in `tools/qa/truth/*-truth.json` (`tools/groundtruth.mjs`).

**Sync metric.** `off` = (site time of the stamp's frame start − (siteNow − delay)) × fps. A perfectly synced wall reads off ∈ (−1, 0]. Only samples where the store says `live/buffering/behind` are counted. Pass = |off| ≤ 1 and spread ≤ 1 frame. Marginal = within ±2. These are in-page reads, so the capture itself adds a little noise. Several runs had other browsers running at the same time, which adds CPU contention.

## Results

| # | Drill | Recording | Result | Evidence |
|---|---|---|---|---|
| 3 | Counts vs truth, live, reloads at 45 / 80 s, after end | train_01 | **pass** | 330/330 checks; final 7/8/8/7/6/8 = truth (`run-train01.log`) |
| 3 | Counts, opened past the end (site 345 s) | train_01 | **pass** | 12/12, final = truth |
| 3 | Counts, reloads at 30 / 80 s, ids renamed | renamed | **pass** | 330/330; final 7/8/8/7/6/8 (`run-renamed.log`) |
| 3+9 | Counts: nasty verdict order, flips, verdict before pour, dups, shadow, junk; reload at 45 s | nasty-events | **pass\*** | All 47 mismatches are n2 off by exactly 1, starting at arr 11.1. The cause is a pour with `t_start:-5,t_end:-2` (seq 1091): the wall drops it, the oracle counts it. Every other bay matches exactly, incl. the traps (naive last-arrival would give n1 7, n4 6; the wall shows 6 and 7 = truth). \*An oracle disagreement, not a wall bug: needs a decision (D-xxx) on whether negative t is malformed |
| 9 | Malformed: no crash, skipped counter rises | nasty-events | **pass** | malformed 0 → 24, no page errors, all tiles live (`run-nasty.log`). train_01 shows 4 of 5 (the `cls:"straw"` det is accepted by design, D-104a) |
| 8 | Bay removed mid-session: count retained | churn | **pass** (live) | c2 lifecycle → removed at 40.7 s, `[data-bay=c2][data-count]=4` kept, footer "REMOVED c2 · 4 cups · off at 40 s" (`churn-45s.png`) |
| 8 | Removed bay after a **reload** | churn | **FAIL** | Reload at 51 s: `[data-bay=c2]` is gone, so the wall total drops by c2's cups (truth c2 = 3 at end). Repro below |
| 8 | Bay added mid-session | churn | **pass** | late-1 appears at 30 s, loading → live within 1.5 s, count 5 = truth at end |
| 6 | 503 camera (c3 for 15 s; k5 for 9 s; bay5 for 6 s) | churn / renamed / train_01 | **pass** | unavailable → live, then in step (c3 p50 −0.96 f) |
| 4 | Planned SSE drop (every 7 s / 19 s / 25 s) | churn / nasty / train_01 | **pass** | `sse=reconnecting` seen, no duplicate or missing counts (all count checks above) |
| 7 | Slow uplink: flagged, others in step | vs-throttle (bay6 40 kB/s) | **pass** (flag) / **marginal** (others) | bay6 "behind 2.4–5.6 s", a sawtooth (falls behind, re-seeks). Others p50 −0.74…−1.05 f, but bay4/bay5 dip to −8 f in about 1 of 6 samples (`run-throttle.log`, `throttle-*.png`) |
| 7 | Slow uplink + 7 bays + disconnect 7 s | churn (c6 35 kB/s) | **marginal** | c6 behind, flagged. c1/late-1/c4/c5 show `buffering` dips of −4…−11 f about every 10 s (c1 |off|≤1 only 30/55) |
| 5 | Server restart: kill at 35.4 s, 5 s down, `--t0` restart | train_01 | **pass** (counts, recovery) / **marginal** (sync) | While down: counts kept, sse reconnecting → down, video `error`, no crash (`restart-down.png`). Recovered without reload in < 6 s, 24/24 count samples exact, offsets p50 −0.74…−1.09 f, |off|≤1 in 9–14 of 21 (`run-restart.log`, `restart-up.png`). Also killed at boot (0.7 s): recovered (`run-restart-at-boot.log`) |
| 2 | In step | train_01 (52 samples / 80 s) | **marginal** | per bay p50 −0.81…−1.06 f, p90 −0.22…−0.47. |off|≤1 24–33/52, ≤2 41–50/52. Spread p50 1 f, p90 4 f, max 8 f. Outliers are transient (one sample). Run alongside the long-run browser |
| 2 | In step, 9 bays | vs-9bay | **marginal** | p50 −0.53…−0.91 f; |off|≤2 16–25/25 per bay; spread p50 1.2 f, p90 4 f; no bay stuck loading (`run-9bay.log`) |
| 11 | Segments / gap | train_01, churn | **pass** | bay3 = `gap` for 20–28 s, back in step after (bay3 p50 −1.06 f) |
| 12 | Connections, 9 bays | vs-9bay | **pass** | all 9 tiles live, decoded stamps on all 9, SSE live |
| 13 | Long run 10 min | train_01 (90 s live, then 8.5 min ended) | **pass, weak** | heap 12.1 MB flat (coarse `performance.memory`), live timeouts 1–2, intervals 7 constant, DOM 258 → 312 (feed fills) then flat, rAF 60/s, feed 91, counts stay = truth (`longrun.log`). Weak: only the first 90 s were live footage |
| 14 | No hardcoding | wall/src | **pass, 1 note** | `no-hardcode.sh`: hits are Tailwind classes, tuning constants and test fixtures. Note: `components/shell/navbar.tsx` has a static SITES list, so the picker shows "Westfield Mall" on site `other-site-7` (`renamed-1366x768.png`) |
| 15 | Viewports | renamed | **pass** | `shots/renamed-1920x1080.png`, `renamed-1366x768.png`: 6 tiles visible, no horizontal scroll, whole frames, stamp uncovered, portrait tile letterboxed |
| — | Page errors | all runs | **pass** | 0 pageerrors. Console shows only expected resource errors (503, connection refused/aborted while the server was down) |
| 1 | Clean build from scratch | — | not run (used the existing wall/out) |
| 10 | Boxes on the right frame through det burst/dropout | nasty-events | not run (boxes seen on the cup in screenshots; no frame-level check) |

## Failure repro

**F1: removed bay disappears after reload** (owner: stream: events/store; lead if the page builds tiles only from the manifest)
1. `node tools/qa/make-recording.mjs churn && node server.js --data tools/recordings/churn --app wall/out --port 8806`
2. Open `/app/` before 40 s. At 40 s, c2 is removed (faults.removed + `stream_removed` record seq ~4000). `[data-bay=c2][data-count]` = 4. Correct.
3. Reload at ≥ 41 s. `/manifest` no longer lists c2, but the backfill (since=-1) still carries c2's pours and its `stream_removed`. After the reload there is no `[data-bay=c2]`, and the header total is short by c2's cups. Expected: the removed bay is rebuilt from the backfill as `removed`, with its count (truth: 4, then 3 after the late void at arr 63.7).

## Open risks
- Sync sits at the edge: median about 1 frame behind ideal, with transient 3–8 frame dips (buffering) under load or throttle. The stall-on-buffering path sets this.
- A throttled bay seems to slow the others (churn); possibly the shared 3-slot fetch limiter (D-201). Not proven.
- Negative/zero `t` pour handling is undecided (the oracle and the wall disagree).

## After fixes (wall/out rebuilt by lead: F1 1017953, DISPLAY_DELAY_S 1.0 D-205 + slow-uplink lane D-206 eefdfc3, navbar site 19bb212)

Logs: `tools/qa/shots/after/`. Spread now **excludes bays in state `behind`** (flagged by design). Runs were sequential except the three count runs (renamed, nasty, churn ran together).

| # | Drill | Recording | Before | After fixes | Evidence |
|---|---|---|---|---|---|
| 1 | Clean build | — | not run | **pass** (lead: `rm -rf node_modules .next out && npm install && npm run build`, 117 unit tests green) | lead report |
| 3 | Counts, reloads 45 / 93 s (after end) | train_01 | pass | **pass** 360/360, final = truth | `after/run-train01.log` |
| 3 | Counts, reloads 30 / 92 s | renamed | pass | **pass** 360/360 | `after/run-renamed.log` |
| 3 | Counts, reloads 45 / 92 s | nasty-events | pass\* | **pass\*** 308/360: all 52 misses are n2 off by 1 (the oracle counts the negative-t pour seq 1091, the wall drops it). Needs a decision | `after/run-nasty.log` |
| 8 | Removed bay after reload (F1) | churn | **FAIL** | **pass**: reload at 50.3 s and again at 92.2 s, `[data-bay=c2]` present, 4 → 3 after the late void; final c1 7 · c2 3 · c3 8 · c4 7 · c5 6 · c6 8 · late-1 5 = truth, 360/360 | `after/run-churn.log`, `after/churn-*.png` |
| 2 | In step | train_01 (55 samples, 2 reloads) | marginal | **pass**: every bay |off| ≤ 2 in 100% of samples (min −1.75). p50 −0.84…−0.99, except bay5 −0.29 (bay5 sits about 0.55 f ahead of the rest; it is the bay that started after its 503). Spread p50 0.8, p90 1.8, max 2.2 f. No dips | `after/run-train01.log` |
| 2 | In step, 9 bays | vs-9bay (30 samples) | marginal | **pass/marginal**: all bays |off| ≤ 2 in 100%, 30 fps bays p50 −0.14…−0.01. **25 fps bays (cam-b, cam-h) p50 −0.71/−0.77**, so spread p50 1.2, p90 1.6, max 1.8 f | `after/run-9bay.log` |
| 7 | Healthy bays next to a throttled bay + 7 s SSE drops + add/remove | churn | marginal | **pass**: c1/c4/c5/late-1 |off| ≤ 1 in 55/55 (p50 −0.47…−0.52), c3 39/40. c6 flagged `behind`. Spread excl. behind p50 0, p90 1, max 5.2 f (3 of 55 above 1). The buffering dips are gone | `after/run-churn.log` |
| 7 | c2 on churn, p50 −0.82 f | churn | — | **explained**: c2 is a copy of bay2 at **25 fps**. A 25 fps frame (40 ms) does not line up with 60 Hz vsync (16.7 ms), so each frame appears up to one refresh late, about 0.4 frame at 25 fps. 30 fps frames are exactly 2 refreshes. The same offset shows on cam-b/cam-h (25 fps) in vs-9bay. Not a mapping bug: |off| ≤ 2 in 23/24 | |
| 5 | Server restart, kill at 30.3 s, 5 s down, `--t0` | train_01 | pass / marginal | **pass**: while down, counts kept, sse → down, video `error`, no crash. After restart, counts exact and every bay |off| ≤ 2 in 21/21. bay1 p50 0.0, bay2 −0.26, bay3–6 −0.95, so about 1 f spread after the restart | `after/run-restart.log` |
| 10 | Det dropout / burst | nasty-events | not run | **partial**: n5 dropout (dets t 50–56 removed) shows detector `late` 52.8–55.8 s and back to `ok` at 57.3. **n4 burst** (primary dets t 60–64 all arrive at 64.2) stayed `ok` at samples 61.9 and 63.4. Expected `late`, since displayT ≈ 62.4 had no det newer than t 60. Boxes-on-frame not checked | `after/nasty.json` |
| 15 | Viewports, wall + desk, site ≈ 20 s | train_01 | pass | **pass**: 6 tiles, 6 data-counts, no horizontal scroll, 0 non-503 errors in all 4. The navbar shows the manifest site id. Nit: desk "Settle the day" headers run together at 1366 ("RelabUnrev."); header says "1 bad records skipped" | `shots/final-wall-1920x1080.png`, `final-desk-1920x1080.png`, `final-wall-1366x768.png`, `final-desk-1366x768.png` |

### Lead follow-ups after the re-run (15:57)

| # | Drill | Recording | Result | Evidence |
|---|---|---|---|---|
| 10 | n4 burst: detector `late` | nasty-events | **pass** after fix | Root cause: the recording carries a det with t = 1e300; it parsed, and "newest det ever seen" stayed 1e300, so n4 always looked on time. Fix D-108 (future-timed records dropped; parser bound; overlay ignores future dets). Re-run: `late` from display 61.2 to 63.3, `ok` again once the burst lands at 64.2 |
| 3 | nasty n2 off by one | nasty-events | **pass by decision** | D-106: a pour with negative times is malformed. The oracle counts it, the wall doesn't, on purpose |
| 15 | Desk view nits | train_01 | **pass** | settle headers spaced ("Rel", "Open"), "1 bad record skipped" (`shots/final2-desk-1366x768.png`, all stamps 30.67/30.68) |
