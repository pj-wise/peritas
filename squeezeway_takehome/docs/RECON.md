# RECON — train_01

Produced by `recon-analyst`. Reproduce with (each takes `--data <dir>`, no train_01 literals):

```bash
node tools/video.mjs       --data data/train_01   # ffprobe/ffmpeg; frames + stamp decode -> tools/out/train_01-video.json, tools/out/frames/
node tools/recon.mjs       --data data/train_01   # events analysis -> tools/out/train_01-recon.json (+ .txt dump)
node tools/groundtruth.mjs --data data/train_01 [--at 45]   # -> tools/out/train_01-truth.json
node tools/stamp.mjs <frame.png>                  # decode a frame stamp (bay index + file frame number)
```

Run `video.mjs` before `recon.mjs` (recon reads the measured strip height from the video JSON; or pass `--strip-px`).

## Summary

1. **Counts (ground truth, final):** bay1 7 · bay2 8 · bay3 8 · bay4 7 · bay5 6 · bay6 8 (total 44). Counting shadow pours would give bay6 **17**. No count in train_01 depends on verdict ordering. Every pour has at most one verdict, so the decided_at trap isn't in this recording. The hidden ones will have it.
2. **Detection latency (primary, `arr - t`):** p50 0.15 s, p99 **0.249 s**, max **0.25 s** on every bay, apart from one **bay2 stall**: no bay2 dets arrive between arr 36.143 and 40.000, then 44 backlogged dets for t 36.0–39.44 come in a 0.5 s flush (seq 3913–4012, latency up to **4.355 s**). The 22–25% of dets that arrive out of `t` order are normal.
3. **Shadow model `v2-shadow` on bay6 only:** 1350 dets and 9 pours. It uses a **different det schema** (`objects[]` with `label/score/track_id/box_xyxy` in place of `boxes[]` with `cls/conf/track/bbox`). Its boxes are byte-for-byte copies of the v1 boxes and arrive exactly 0.300 s later (latency 0.35–0.55 s). Its pours are v1's shifted by +0.1 s, with ids `p-bay6-v2-NNN`.
4. **5 malformed lines** (seq 1490, 3232, 4685, 5832, 7078). Four of them are hand-injected (spaced JSON, `arr == t` exactly, which means zero latency and is impossible). Each one lands **just before a valid det for the same (bay, t)**, so a "first record per frame wins" overlay would show junk.
5. **Boxes in the frame-stamp strip:** 208 primary boxes (+44 shadow; every bay except portrait bay4) have their top edge inside the 26 px strip. The cup slides to the top-right corner during each pour. **The overlay must clip to below the strip.** Another 229 box instances overshoot the model edge (x2 up to 321.5) or the letterbox content edge (y1 down to 68.6 when the content starts at 70) by ≤1.5 model px. These are real detector boxes: clamp them, don't drop them.
6. **Frame stamp is machine-readable:** 26 px tall at every resolution (6 px pink, a 14 px row of black/white cells, 6 px pink). Each copy is 26 cells: `101` start, 6-bit stream index, 16-bit **file** frame number, even-parity bit. It tiles twice across 640 px frames and once across 360 px. `tools/stamp.mjs` decodes it.
7. **`frame_idx` counts file frames, not site frames.** bay2 (`site_t` 3.2) and bay3's second segment (`file_t` 20 → `site_t` 28) have `frame_idx = file_t × fps`. Use `t`.
8. **Footage gaps:** bay2 has none before 3.2 s. bay3 has none for site 20–28 s, and its pour `p-bay3-002` (t 23.227–27.31, seq 2674) sits **entirely inside that gap** with zero cup dets. It got verdict `ok` at seq 3814, so it counts.
9. **Video:** VP9 WebM, keyframe every **1.0 s** on every bay, **Cues present before the first cluster** (offset 511, so seeking needs no tail fetch). The header up to the first cluster is about 16.9 KB. Average bitrate is 473–591 kbit/s. No throttle in train_01.
10. **No `stream_added`/`stream_removed` records in train_01, and faults.json has none either.** The only faults are SSE `disconnect_every: 25` and bay5 503 until site 6 s. Those code paths can only be tested with synthetic recordings.

## Manifest

- site `squeezeway-mall-01`, duration **90** s, `model_input` 320x320 `letterbox`.
- `defaults` (verbatim):
  - "Timestamps (t) are site time in seconds and are authoritative. fps in this manifest is nominal."
  - "A stream's file covers its listed segments of site time; between segments there is no footage."
  - "Shadow model output (model != v1) is for comparison only and must not be counted."
  - "Verdicts carry decided_at; the latest decision stands."
  - "The set of bays may change while the wall is open."
  - The primary model is declared only implicitly: "model != v1" is shadow. `groundtruth.mjs` parses `v1` out of this text, with `--primary` as an override.

| id   | size                 | fps    | segments (file_t → site_t, dur)         | no footage (site s) | letterbox content in 320² |
| ---- | -------------------- | ------ | --------------------------------------- | ------------------- | ------------------------- |
| bay1 | 640x360              | 30     | 0→0, 90                                 | —                   | x 0–320, y 70–250         |
| bay2 | 640x360              | **25** | 0→**3.2**, 86.8 (file_t ≠ site_t)       | **0–3.2**           | x 0–320, y 70–250         |
| bay3 | 640x360              | 30     | 0→0, 20 · **20→28, 62** (multi-segment) | **20–28**           | x 0–320, y 70–250         |
| bay4 | **360x640 portrait** | 30     | 0→0, 90                                 | —                   | **x 70–250**, y 0–320     |
| bay5 | 640x360              | 30     | 0→0, 90                                 | —                   | x 0–320, y 70–250         |
| bay6 | 640x360              | 30     | 0→0, 90                                 | —                   | x 0–320, y 70–250         |

## Faults and their wall-visible symptoms

faults.json: `{"disconnect_every":25,"unavailable_until":{"bay5":6},"throttle_bps":{},"added":{},"removed":{}}`

| key                         | server.js effect                                                               | what the wall sees                                                                                                                                                                                                                                                                                                                          |
| --------------------------- | ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `disconnect_every: 25`      | every SSE client is ended 25 s after **its own** connect (checked every 25 ms) | EventSource `error`, then a reconnect after `retry: 500` ms. The browser sends `Last-Event-ID`, so with native EventSource no records are lost. A custom fetch-based client must resend `since`. Expect drops at about 25/50/75 s after page open.                                                                                          |
| `unavailable_until.bay5: 6` | `/streams/bay5.webm` → **503, `Retry-After: 2`** until site 6.0 s              | bay5 tile has no video for 0–6 s; its dets (from seq 1) arrive regardless. The wall must retry, not give up. A wall opened at t<6 first retries at about 2 s intervals.                                                                                                                                                                     |
| `throttle_bps: {}`          | none                                                                           | none in train_01. The server always logs "paced at" if a throttle is set.                                                                                                                                                                                                                                                                   |
| `added/removed: {}`         | none                                                                           | none in train_01. **Note:** `currentManifest()` only adds/removes streams in `/manifest` responses. Whether the hidden recordings _also_ carry `stream_added/removed` records in events.jsonl is up to them: the server does not generate those records from faults. The wall must handle both (poll `/manifest` **and** read the records). |

Live-edge behaviour (server.js): bytes before the first cluster and after the last are always served. Cluster bytes are served only up to the frame whose file time ≤ the live edge, and a range that reaches past it **stays open, waiting**. 503s apply to every request for that file, including the header.

**Throttle check:** not applicable (no throttles). Average needs: bay1 73.9 kB/s, bay2 69.3, bay3 59.1, bay4 61.1, bay5 60.6, bay6 72.2 kB/s. Any `throttle_bps` below these cannot keep up live: at throttle T against need N the bay falls behind by 60·(N/T − 1) s per minute. `tools/video.mjs` computes this automatically for hidden-style recordings.

## Events

- **9161 lines**, seq **1..9161**, contiguous, `arr` non-decreasing, first seq 1. `since=0` and `since=-1` both get everything. Prefer `-1` in case a recording starts at seq 0. arr runs from 0.062 to **90.465**, so records arrive after the 90 s manifest duration (last det t 89.933).
- By type: det 9069 (v1 7719, v2-shadow 1350), pour 64 (v1 55, v2-shadow 9), verdict 27. Valid det counts per bay: bay1 1350, bay2 1085, bay3 1230, bay4 1350, bay5 1350, bay6 1350 (+1350 shadow).
- **Det cadence:** one det every **2nd frame**, exactly: 0.067 s at 30 fps, 0.08 s at 25 fps, with no missed frames anywhere. Half of all displayed frames have no det of their own, so the overlay must hold the nearest det for about one cadence.
- **cls:** only `cup` and `hand` in valid records (plus one injected `straw`). conf 0.55–0.98. Track ids repeat per pour cycle (1/2, 11/12, 21/22 … 91), with cup and hand on alternating ids.
- **Det latency `arr - t` (s):**

| bay / model         | n    | min   | p50   | p95   | p99       | max       | out-of-order |
| ------------------- | ---- | ----- | ----- | ----- | --------- | --------- | ------------ |
| bay1 v1             | 1350 | 0.050 | 0.146 | 0.238 | 0.248     | 0.250     | 24%          |
| bay2 v1             | 1085 | 0.050 | 0.150 | 0.249 | **3.494** | **4.355** | 22%          |
| bay2 v1 excl. stall | —    | —     | —     | —     | 0.248     | 0.250     | —            |
| bay3 v1             | 1230 | 0.050 | 0.147 | 0.240 | 0.249     | 0.250     | 23%          |
| bay4 v1             | 1350 | 0.050 | 0.150 | 0.239 | 0.248     | 0.250     | 24%          |
| bay5 v1             | 1350 | 0.050 | 0.152 | 0.239 | 0.247     | 0.250     | 24%          |
| bay6 v1             | 1350 | 0.050 | 0.154 | 0.241 | 0.248     | 0.250     | 25%          |
| bay6 v2-shadow      | 1350 | 0.350 | 0.454 | 0.541 | 0.548     | 0.550     | 25%          |

The brief says 50–500 ms. The primary model in train_01 never goes past 250 ms except in the stall. Hidden recordings may use the full 500 ms.

- **Stall/burst:** bay2 det arrivals stop from arr 36.143 to 40.000 while footage exists, then flush 44+ dets (t 36.0–39.44) between arr 40.000 and 40.46. That is the only burst (≥6 dets of one bay within 50 ms, at arr 40.079, seq 3918–3932). No arr value is shared by more than 5 records.
- **Dropouts:** none while footage exists. bay3 has no dets from t 20.0 to 28.067, which is its footage gap: the detector is silent when the camera is.
- **Dets outside footage:** one bay3 det at t = 20.0 exactly, on the segment end boundary.
- **frame_idx:** matches `file_t × fps` for every valid det, and disagrees with `t × fps` on all bay2 dets and on bay3 after site 28.
- **Duplicate (bay, model, t) det records:** only the 4 injected ones (see Malformed). In each case the injected record arrives first, at `arr == t`, and the genuine det arrives 0.08–0.18 s later.
- **Pours:** 9 per bay per model (bay3 10). No duplicate ids, no `t_end < t_start`, no pours on unknown or removed streams, no overlapping pours on a bay. `arr - t_end`: 0.11–0.77 s (p50 0.29). Durations 2.5–5.5 s. Sizes S 22 / M 26 / L 16. Pour ids embed the bay id, but don't rely on that.
- **Verdicts:** 27 total: ok 12, void 11 (reasons: test pour 4, spill 5, no cup 2), relabel 4 (relabels carry `size`; voids carry `reason`). **Each pour has at most one verdict.** No verdict arrives before its pour, none references an unknown pour, none touches a shadow pour, and none shares a decided_at. `arr - decided_at` is 0.54–3.48 s: the desk's decision reaches the wall up to 3.5 s later. 28 primary pours never get a verdict and count as cups.
- **stream_added / stream_removed:** none in events, none in faults.json.

## Malformed records

Every line that fails validation:

| seq  | arr    | bay  | what is wrong                                                                                                                                                                                            | genuine record for the same frame      |
| ---- | ------ | ---- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- |
| 1490 | 15.000 | bay2 | **Truncated JSON**: `{"type":"det","stream":"bay2","model":"v1","frame_idx":10,"t":15.0,"boxes":[{"cls":"cup"` (also `frame_idx` 10 is nonsense for t 15.0, and t 15.0 is not on bay2's 0.08 s det grid) | — (closest real det seq 1498, t 15.04) |
| 3232 | 33.000 | bay1 | `conf: "n/a"` (string, not a number); spaced JSON; `arr == t`                                                                                                                                            | seq 3249 (arr 33.137, 0 boxes)         |
| 4685 | 47.000 | bay1 | `bbox: null`; spaced JSON; `arr == t`                                                                                                                                                                    | seq 4697 (arr 47.083, 1 cup box)       |
| 5832 | 58.000 | bay4 | `bbox: [-40, 10, 900, 400]`, outside 320x320 and far outside the 360x640 letterbox; spaced JSON; `arr == t`                                                                                              | seq 5846 (arr 58.099, 0 boxes)         |
| 7078 | 70.000 | bay1 | `cls: "straw"` (unknown class); spaced JSON; `arr == t`                                                                                                                                                  | seq 7101 (arr 70.182, 0 boxes)         |

Suspicious but **valid** (clamp, don't drop):

- **Model-edge overshoot ≤ 1.5 px** (x2 up to 321.5 or y slightly negative), 93 boxes. **Letterbox-padding intrusion ≤ 1.4 px** (y1 down to 68.6 against a content top of 70; bay4 x across 70/250), 136 boxes. Seqs per bay: bay1 1109, 1185, 1187, 2052, 2121, 2918, 2920, 4049, 4103, 4123, 4129, 5104, 5831, 5908, 5914, 6929, 6992, 7001, 7858, 7870, 8683 · bay2 1337, 1340, 1355, 2969, 3034, 3037, 3915, 3997, 4007, 4769, 4836, 4838, 4848, 5668, 5744, 6820, 6898, 7652, 7718, 8428, 8480 · bay3 881, 888, 1925, 1937, 2768, 2777, 3718, 3775, 4800, 4867, 4870, 5642, 6413, 6474, 6485, 7296, 7346, 8196, 8273 · bay4 2747, 2765, 3808, 3810, 4658, 4681, 5779, 5821, 6791, 6837, 7806, 7844, 7848, 8657, 8698 · bay5 1168, 1245, 2104, 2115, 2158, 2173, 3014, 3071, 3088, 3093, 3806, 3881, 4977, 4978, 5952, 5963, 5967, 6702, 6762, 6773, 6777, 7774, 7781, 8525, 8532, 8534 · bay6 1050, 1101, 1112, 1829, 1898, 1905, 1913, 2998, 3917, 3933, 3948, 4893, 5768, 6664, 7536, 7557, 7615, 8401, 8409 (and the 19 matching shadow copies). Full list: `tools/out/train_01-recon.json` → `warnings`.
- **All 1350 shadow dets** use the alternate `objects/label/score/track_id/box_xyxy` schema. A validator that requires `boxes` must _skip_ these cleanly, not throw.

## Ground truth

`node tools/groundtruth.mjs --data data/train_01` → `tools/out/train_01-truth.json`. Rules: cup ⇔ model is primary (v1) ∧ effective verdict ≠ void. The effective verdict has the greatest `decided_at`, with ties going to the higher seq. Duplicate ids count once, and relabel keeps the cup with its new size.

| bay  | **count** | pours (v1) | voided                                     | relabeled              | no verdict yet | shadow pours (not counted) | S/M/L of counted |
| ---- | --------- | ---------- | ------------------------------------------ | ---------------------- | -------------- | -------------------------- | ---------------- |
| bay1 | **7**     | 9          | 2 (p-bay1-000 test pour, -004 test pour)   | 2 (-002 S→L, -003 L→M) | 4              | 0                          | 2/3/2            |
| bay2 | **8**     | 9          | 1 (-003 no cup)                            | 1 (-004 M→L)           | 4              | 0                          | 2/3/3            |
| bay3 | **8**     | 10         | 2 (-004 spill, -005 spill)                 | 0                      | 5              | 0                          | 2/3/3            |
| bay4 | **7**     | 9          | 2 (-001 test pour, -004 no cup)            | 0                      | 5              | 0                          | 2/2/3            |
| bay5 | **6**     | 9          | 3 (-000 spill, -003 spill, -004 test pour) | 1 (-002 M→S)           | 4              | 0                          | 3/3/0            |
| bay6 | **8**     | 9          | 1 (-003 spill)                             | 0                      | 6              | 9                          | 3/3/2            |

- Hand-checked bay1 and bay5 against the raw records; both match.
- **Readings A/B** (duplicate pour: first vs last copy wins; pour after `stream_removed`: frozen vs ignored) **agree on every bay** in train_01. The one flagged ambiguity is `p-bay3-002`, counted though it lies entirely in bay3's footage gap.
- **Naive-counter traps:** "last-arriving verdict wins" gives the same counts here, because there are no multi-verdict pours. "Count shadow" gives bay6 = 17.
- **Counts at a site time** (arrival-based: everything with `arr ≤ t` has been received): `node tools/groundtruth.mjs --data data/train_01 --at 45` → bay1 3, bay2 4, bay3 4, bay4 3, bay5 3, bay6 4. The full `timeline` of `{arr, seq, bay, count, from, cause}` (66 changes) is in the truth JSON. First change: bay3 0→1 at arr 7.831 (seq 743). First void: bay1 2→1 at arr 23.37 (seq 2307).

## Video

| bay  | codec       | size    | fps | duration                       | keyframe interval | Cues                        | avg bitrate |
| ---- | ----------- | ------- | --- | ------------------------------ | ----------------- | --------------------------- | ----------- |
| bay1 | VP9 yuv420p | 640x360 | 30  | 90.0 s                         | 1.0 s (90 KF)     | yes, before clusters (@511) | 591 kbit/s  |
| bay2 | VP9         | 640x360 | 25  | 86.8 s                         | 1.0 s             | yes                         | 554 kbit/s  |
| bay3 | VP9         | 640x360 | 30  | 82.0 s (= 20 + 62 of segments) | 1.0 s             | yes                         | 473 kbit/s  |
| bay4 | VP9         | 360x640 | 30  | 90.0 s                         | 1.0 s             | yes                         | 489 kbit/s  |
| bay5 | VP9         | 640x360 | 30  | 90.0 s                         | 1.0 s             | yes                         | 485 kbit/s  |
| bay6 | VP9         | 640x360 | 30  | 90.0 s                         | 1.0 s             | yes                         | 578 kbit/s  |

- File size and fps match the manifest on every bay. bay3's file is **contiguous**: the 8 s site gap is not in the file, and file 20.0 jumps to site 28.0.
- EBML order: SeekHead › Void › Info › Tracks › Tags › **Cues** › Cluster… The first cluster sits at byte 16895, and the server always serves everything before it.
- A seek lands on a keyframe at most 1 s back, so the wall has up to about 1 s of decode-forward after a seek.
- **Frame-stamp strip:** rows **0–25 = 26 frame px** on every bay: 6 px pink (#FF008C), rows 6–19 the bit row, 6 px pink. That is **7.2%** of a 360-tall frame and **4.1%** of the 640-tall bay4, so the height is fixed in pixels, not proportional. It spans the full width. Cells are equal width (640 px: 52 cells of 12.31 px = 2 copies; 360 px: 26 cells of 13.85 px = 1 copy).
  - **Encoding (decoded and verified on 8 frames):** 26 cells = `101` start · 6-bit stream index (bay1 = 1 … bay6 = 6; manifest order and id number coincide here, so which one it is remains unresolved) · 16-bit **file frame number** · 1 even-parity bit over index+frame. Example, bay1 frame 338: `101 000001 0000000101010010 1`. It is clearly built for machine reading: graders decode bay + file frame, then map through the segments to site time.
  - **Burned-in text:** `bayN  site  SS.SSs` at top-left, **just below the strip** (about y 30–50 px). `frame N  file SS.SSs` at bottom-left (about y 340–355 in a 360-tall frame).
- **Brief example verified:** bay1 file frame 338 (stamp decodes to 338; burned-in "site 11.27s") ↔ det **seq 1114**, `t 11.267`, arr 11.389, latency 0.122 s. Cup bbox `[136.7,168.9,181.4,231.6]` maps through scale 0.5 and pad-y 70 to frame `x 273–363, y 198–323`, which sits on the cup. The hand bbox `[267.8,181.0,317.4,209.2]` maps to `x 536–635, y 222–278`, which sits on the hand. Overlay image: `tools/out/frames/train_01-bay1-f338-boxes.png`.
- Frames: `tools/out/frames/train_01-<bay>-file5.png` (one per bay), plus `train_01-bay3-file25.png` (second segment: file 25 shows site 33.00 and frame 750).

## Risks

1. **6 connections per host (HTTP/1.1), still to verify in phase 3.** server.js is plain `http.createServer` (HTTP/1.1, no h2). Chromium allows 6 sockets per host. Six `<video>` elements each hold a range request that **stays open waiting for live bytes**, and the SSE stream, `/manifest` polling and a seventh (added) bay need more. The 7th request queues: SSE starves (counts freeze) or a bay never loads. With more bays in the hidden recordings this is near-certain. Test with 6 bays + SSE + an added bay in Chromium DevTools (Network → "Stalled"). Possible mitigations: MSE with bounded, short range fetches that complete; or bytes requested only up to the live edge so requests finish rather than hang.
2. **Boxes over the stamp strip:** 208 primary boxes reach into the top 26 px. Graders read the strip, so drawing over it costs them the frame read.
3. **Injected junk lands first for its frame:** a first-wins per-frame cache, or partial-record acceptance that keeps the record with only its good boxes, shows wrong boxes for one frame.
4. **Shadow schema differs:** strict parsers may throw on `objects`, and lenient parsers may draw shadow boxes as primary (bay6 doubled, 0.3 s late).
5. **bay2 det stall (36–40 s):** with a display delay under 4.4 s, bay2 shows about 4 s of frames without boxes and then catches up. That is expected. The wall should show it as health ("detector late") rather than freezing the video or stretching the delay.
6. **Verdict ordering and changes of mind are absent from train_01.** Counting logic that is only checked against train_01 would pass a broken implementation. QA needs synthetic recordings with multi-verdict chains whose `decided_at` order differs from arrival order, verdicts before pours, duplicate and conflicting pours, and add/remove of bays.
7. **frame_idx is file-relative:** any code that uses `frame_idx / fps` as site time is wrong on bay2 and bay3.
8. **Records after the manifest duration** (arr up to 90.465): the wall must not treat the end of session as an error, or stop the stream at `duration`.
9. **503 on header requests:** bay5 can't even load metadata until 6 s. Media elements error out on 503, so the wall needs its own retry with backoff that honours Retry-After.

## Open questions for PJ

1. **When should a count change appear?** On record arrival (as `groundtruth.mjs` times it), or delayed by the display delay so it lines up with the video? The two differ by DELAY (about 0.5 s). Proposed: on arrival (D-006).
2. **Shadow model:** hide shadow boxes entirely, or offer them in `--det-shadow` behind a toggle? They are exact copies of v1 here, so showing them by default doubles bay6's boxes. Proposed: hidden by default (D-004).
3. **Strip keep-out for unknown resolutions:** a fixed 26 px measured from train_01, a runtime scan for the pink rows (same-origin video in a canvas, done once per stream), or a generous fraction? Proposed: runtime scan with a fallback (D-003).
4. **p-bay3-002** (a counted pour with no footage at all): count it silently, or flag it in the feed as "no footage"? Proposed: count it and flag it (D-007).
5. **Malformed handling granularity:** drop the whole det record when any box is bad, or keep the good boxes? Proposed: drop the whole record and count it in bay health (D-002).

## Proposed decisions

Appended to `docs/DECISIONS.md` as D-001 … D-008 (all PROPOSED):

- **D-001** Display delay 0.5 s (≈2× primary det p99 of 0.249 s, max 0.25 s outside the bay2 stall).
- **D-002** Malformed records are dropped whole and counted per bay. Boxes up to 1% past the model or letterbox edge are clamped, not dropped. For a given (bay, model, t) the latest valid record wins.
- **D-003** No overlay drawing inside the frame-stamp strip. Boxes are clipped below it, with the keep-out measured at runtime and a fallback.
- **D-004** The primary model is `v1` (per Defaults). Shadow output is never counted, and its boxes are hidden by default. The validator accepts the alternate shadow schema without throwing.
- **D-005** Overlay shows the det nearest the displayed frame within one det cadence, and nothing older.
- **D-006** Counts update on record arrival, not delayed.
- **D-007** Pours in footage gaps count. The feed marks them "no footage".
- **D-008** Detector-late health state when a bay's newest det is more than 1 s behind the displayed time while footage exists.
