---
name: recording-recon
description: Analyse a Squeezeway recording (manifest, events.jsonl, faults.json, webm streams) and produce findings plus an independent ground-truth cup count. Use before building anything, and on every synthetic recording.
---

# Recording recon

The brief says the recording "has things in it this brief does not mention, and noticing them is most of the job". Your output becomes the "What I Found In The Recording" section of NOTES.md and the oracle QA checks against.

Read-only on `data/`. Write only to `tools/` and `docs/`. Every script takes `--data <dir>` so it runs on hidden-style synthetic recordings too.

## 1. Manifest

- Streams: id, url, width x height, fps, segments. Flag multi-segment streams, gaps, and segments whose `file_t` ≠ `site_t`.
- `model_input` (size, `fit`). Copy `defaults` **verbatim**; check whether it declares the primary model.
- `duration`.

## 2. faults.json (server-only; the wall never reads it)

Map each key to its effect, using `server.js`:

- `disconnect_every`: SSE client dropped every N s.
- `unavailable_until[id]`: 503 + `Retry-After: 2` until site time N.
- `throttle_bps[id]`: stream paced at N bytes/s.
- `removed[id]`: leaves the manifest at site time N.
- `added[id] = {at, manifest}`: joins the manifest at `at`.

For each throttled stream, compare `throttle_bps` against the file's average bitrate (`ffprobe` size/duration). State plainly whether that bay **can** keep up live, and how far it falls behind per minute if not.

## 3. events.jsonl (write `tools/recon.mjs`)

Parse as `head<TAB>record`. Report:

- **Sequence:** first seq (if it is 0, the wall must use `?since=-1` to get everything, because the server sends `seq > since`); gaps; monotonic?
- **Counts:** by type, by stream, by model.
- **Det latency** `arr - t`: min/median/p95/p99/max per bay. Out-of-order rate (t decreasing in arrival). Bursts (more than 5 records with the same arr). **Dropouts**: gaps > 1 s in det `t` per bay while footage exists.
- **Det content:** `cls` values (anything besides cup/hand?), conf range, track ids, boxes inside the letterbox padding or outside model space, frame_idx vs `t * fps` disagreement.
- **Pours:** per bay per model; duplicate ids (identical or conflicting?); `t_end < t_start`; pours for unknown or removed streams; `arr - t_end` distribution.
- **Verdicts:** status values (every distinct one); multiple verdicts per pour; cases where arrival order ≠ `decided_at` order (the trap); verdicts arriving **before** their pour; verdicts for pours that never appear; flip sequences (void → relabel → void…).
- **stream_added / stream_removed:** time and payload, compared with faults.json; does the added manifest include segments?
- **Malformed:** list **every** bad line with seq and what is wrong (unparseable JSON, missing or ill-typed field, NaN/Infinity/strings as numbers, bbox not 4 finite numbers or x2 ≤ x1, unknown type, unknown stream, times outside the session, …).
- Anything else odd. Look hard; this is the scored part.

## 4. Ground truth (write `tools/groundtruth.mjs`)

Implement the counting rules **independently of wall code** (no imports from `wall/`), so one bug cannot hide in both:

- cup ⇔ pour.model is primary ∧ effective verdict ≠ void
- effective verdict = max `decided_at`, ties broken by higher seq
- duplicate pour ids counted once

Output `tools/out/<recording>-truth.json`: per bay the final count, plus a timeline of `{arr, bay, count}` changes, so QA can check the count expected at any site time (for example after reload at t = 45). Where a rule is ambiguous (duplicate conflicting pours, verdict on an unknown pour, pour on a removed bay), compute both readings and flag them.

## 5. Video

- `ffprobe`: codec, fps, keyframe interval (it sets how fast a seek lands), duration, Cues present.
- Extract one frame per bay (`ffmpeg -ss 5 -frames:v 1`). Measure the **frame-stamp strip height** in frame pixels (the overlay must not draw there). Note where the burned-in site time sits.

## 6. Connection-limit check

Chromium allows 6 HTTP/1.1 connections per host. Six live videos + SSE + manifest polling + an added bay is more than 6, and live range requests stay open while they wait for footage. Note this as a **risk to verify** in phase 3; you cannot settle it from the files.

## Output: `docs/RECON.md`

Sections: Summary (10 bullets max) · Manifest · Faults and their wall-visible symptoms · Events · Malformed records (table) · Ground truth (table per bay) · Video · Risks · **Open questions for PJ** · **Proposed decisions** (also appended to `docs/DECISIONS.md` as PROPOSED).
