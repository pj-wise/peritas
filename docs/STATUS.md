# Status (newest on top)

## ▶ DECISIONS FOR PJ TO CONFIRM (one pass; details in docs/DECISIONS.md)

Tick or reject each, then flip its heading in DECISIONS.md to CONFIRMED/REJECTED. notes-writer drafted NOTES.md from these as if confirmed; anything you reject must come out of NOTES.md.
Superseded (no action): D-001 and D-202 (delay 0.5 s) → replaced by D-205 (1.0 s).

- [ ] **D-002** Malformed records: drop whole record, clamp near-edge boxes, latest valid det per frame wins
- [ ] **D-003** Nothing drawn over the frame-stamp strip
- [ ] **D-004** Primary model v1; shadow never counted, hidden by default
- [ ] **D-005** Det-to-frame matching within one det cadence
- [ ] **D-006** Counts change on record arrival
- [ ] **D-007** Pours inside a footage gap still count, flagged in the feed
- [ ] **D-008** "Detector late" health state
- [ ] **D-301** Hold the last boxes ≤ 120 ms when a frame has no det
- [ ] **D-302** Stamp keep-out = max(26 frame px, 4% of frame height), no runtime scan
- [ ] **D-303** Detector health computed by the overlay on a 500 ms interval
- [ ] **D-304** Overlay drawing: colours, unknown classes, label size
- [ ] **D-305** Shadow boxes behind a `showShadow` prop
- [ ] **D-101** Bay diff is against the previous /manifest, not the store
- [ ] **D-102** Session reset keeps the site's bays, wipes everything else
- [ ] **D-103** Counting details: first pour wins, relabel size only while relabel is effective, pours after removal count
- [ ] **D-104a** (lead amendment to D-104) Unfamiliar box classes are kept, drawn neutral
- [ ] **D-104** Box validation: 1% edge tolerance against model_input (class rule replaced by D-104a)
- [ ] **D-105** Stream health thresholds
- [ ] **D-201** Video over MSE with bounded range fetches through one shared limiter (3 slots)
- [ ] **D-203** Slow uplink: play behind with a lag badge, jump forward at 6 s behind
- [ ] **D-204** Video states and when a tile shows nothing
- [ ] **D-301a** (lead) An empty detection between boxed ones is a miss, covered by the hold
- [ ] **D-106** (lead) A pour with negative or impossible times is malformed, not counted
- [ ] **D-401** (lead, UI) Wall view vs desk view, picked by width, switchable
- [ ] **D-410** (lead, dev only) "Restart day" button via tools/dev/site-control.mjs, hidden in a grader's build
- [ ] **D-411** (lead, UI) Starter sidebar and top bar removed; the wall header carries brand, site, stats, controls
- [ ] **D-412** (lead, UI) Tiles fill the screen (black letterbox around the picture); count glows instead of a box
- [ ] **D-413** (lead, UI) Visual system after PJ's reference app: navy panels, caps labels, extra-bold numbers, segmented Wall/Desk
- [ ] **D-414** (lead) A camera's Retry-After wins over our backoff (bay5 back at 6.4 s, not 9.8 s)
- [ ] **D-415** (lead, UI) Header live count and trouble names settle together; no status card over live video
- [ ] **D-402** (lead, UI) Health pills are debounced: trouble shows after 1 s, recovery after 1.5 s
- [ ] **D-403** (lead, UI) Removed bays leave the grid but keep their count on screen
- [ ] **D-404** (lead, UI) Wall feed shows only what moves a count or needs attention
- [ ] **D-405** (lead, UI) A bay that crashes rendering shows a fault card and retries itself
- [ ] **D-107** Bays known only from the backlog are kept as removed placeholders
- [ ] **D-205** Display delay raised to 1.0 s (supersedes D-001/D-202)
- [ ] **D-206** Slow bays get their own fetch lane; healthy reads are time-bounded
- [ ] **D-108** (lead) Records timed in the future are malformed
- [ ] **D-406** (lead, UI) A server outage is one alarm, not six camera faults
- [ ] **D-407** (lead) Cameras retry as soon as the server answers again
- [ ] **D-408** (lead, UI) Wall view names the bays in trouble; tiles carry a tinted header
- [ ] **D-409** (lead, UI) Desk tools: bay focus, settle CSV, shadow toggle, full screen

## CP5 · NOTES.md draft — done (16:01)

- NOTES.md drafted by notes-writer from the PROPOSED decisions (none CONFIRMED yet): template headings kept, plus "How I Know It's Right"; 32 decisions merged into 18 situation → choice → reason bullets, led by the 1.0 s delay with its measured numbers.
- ~2,000 words, which is longer than the brief's "a page or two". First cuts if needed: the minor decision bullets (health debounce, video states, feed, tile crash) and the How-I-Know sub-bullets.
- TODO(PJ) left in NOTES.md: the draft-from-PROPOSED banner, keep or strip the QA hooks (`window.__wall`, `?delay=`, `?fixture=`), Time Spent.
- Lead corrections: the shadow toggle is prop-only (not in the UI), 120 tests, the "no footage" marker verified on screen.
- Final wall HEAD: see `git -C wall log --oneline` (18 commits; working tree clean, lint 0 warnings, tsc clean).

## CP4 · QA — done (15:57)

- 20 drills on train_01 + 5 synthetic recordings (renamed, nasty-events, churn, vs-9bay, vs-throttle); full table in docs/QA.md (before/after columns).
- **Counts: pass everywhere** (360/360 per recording incl. reloads mid-session, after the end, opened at 345 s), incl. every verdict trap; nasty n2 differs by design (D-106).
- **Sync: pass.** Raised delay to 1.0 s (D-205): train_01 every bay within ±2 frames in 100% of samples, spread p90 1.8; was 4–8-frame dips at 0.5 s. 25 fps bays sit ~0.4–0.7 f behind 30 fps ones (60 Hz vsync quantisation, not a mapping bug).
- Fixed in the loop: F1 removed bay lost after reload (stream); throttled bay starving others → separate slow fetch lane (video, D-206); future-timed junk record hid a detector stall (lead, D-108); settle table/wording nits.
- Pass: server restart with --t0 (recovers without reload, counts exact), 503s, bay added/removed, SSE drops every 7/19/25 s, gap, 9 bays (connection limit solved by MSE+limiter), malformed (no crash), 10-min run (heap flat), no hardcoding, both viewports, zero page errors, clean `rm -rf node_modules .next out` rebuild.
- Still open / not verified: boxes-on-frame frame-by-frame during a det burst (seen on cup in screenshots only); long run only had 90 s of live footage; bay5 ~0.5 f ahead after its 503 and bay1 ~1 f ahead after a server restart (within ±2).

## CP3 · One bay, then all bays, end to end — done (15:25)

- Engine (stream-engineer, 109 tests incl. full replay = truth at end and at reloads 30/45/80 s), video (video-sync-engineer, MSE), overlay (overlay-engineer) all landed; lead wired them in `lib/boot.ts` and a minimal wall page (PJ's Cursor UI was not in yet).
- **Connection limit was real:** 9 native <video> + SSE in Chromium → 3 bays never loaded and SSE got 0 events. Fixed with MSE + bounded range fetches through one 3-slot limiter (D-201).
- Built export under server.js, Chromium 1920x1080: every `data-count` = ground truth at every sample (incl. a void taking bay1 2→1, planned SSE drop at 25 s, final 7/8/8/7/6/8 after the end). Stamps read off screen at 22.17 target: 22.17/22.16/gap/22.13/22.17/22.17 → in step within 1 frame; bay3 shows "No footage · resumes 28.0 s". Screens: tools/qa/shots/cp3b-*.png.
- Boxes sit on the cup (verified on screen and in tools/out/frames/train_01-overlay-check.png); nothing over the stamp.
- Fixed during integration: tile-health selector returned a new object per read → React #185 loop (error boundaries contained it to each tile, as designed); empty det between boxed ones made the cup box blink (D-301a); parser dropped records with unfamiliar classes (D-104a).
- Shell changes (logged): sidebar collapsed to icons by default, "Squeezway" typo, "desk"→"Desk", Wall marked active, site picker shows labels not raw ids.
- Watch in QA: bay5/bay6 sometimes 3–4 frames behind in screenshots (possibly screenshot timing or CPU contention); automatic stamp decoding of scaled tiles is unreliable (decoder works at native size).
- Phase 4 (overlay) ran in parallel with phase 3 since the PresentedFrameBus contract already existed: saved ~30 min.

## CP2 · Contracts — done (15:05)

- `wall/src/lib/contracts.ts`: SiteClock (siteNow/displayT/onTick/onSessionReset/onManifest), Bay (lifecycle active|removed, order, addedAt/removedAt), VideoState (loading/live/buffering/behind/unavailable/gap/not_started/ended/error/removed) + VideoHealth{since,lagS,retryAt,resumesAt}, PresentedFrame + PresentedFrameBus, Det + DetBuffer/DetBufferRegistry (replace on same (model,t)), DetectorState ok|late|silent|unknown, Pour/Verdict/BayCounts{counted,voided,relabeled,pendingVerdicts,shadowPours,bySize,lastPour}, FeedItem union, StreamHealth (malformed, malformedByBay, recentBad), WallState + WallActions, WallStoreApi (zustand shape), TileHealth, SiteHealthSummary, WallRuntime.
- `lib/selectors.ts` (pure; tileHealth → pill level/label), `lib/runtime.tsx` (`WallRuntimeProvider value=…`, `useRuntime()`, `useWall(selector)`; wrap array/object selectors in `useShallow`).
- `lib/fixtures`: `createFixtureRuntime(name)` for all-healthy, one-503, one-behind, one-removed, one-gap (+ detector late), two-bays, nine-bays, events-down. Non-train ids, 1280x720 + one portrait, model_input 416.
- **PJ / Cursor can start now** (KICKOFF_CURSOR.md). Mount tiles as: container `relative` with `aspect-ratio: w/h` → `<BayVideo bay>` + `<DetectionOverlay bay>` both `absolute inset-0` (lands in phase 3/4).
- Packages: zustand, vitest (dev). Commits 8300a96, then the recon update.

## CP1 · Recon — done (15:01, ~11 min)

- Ground truth: bay1 7 · bay2 8 · bay3 8 · bay4 7 · bay5 6 · bay6 8 = 44 (bay6 would be 17 if shadow counted). At t=45: 3/4/4/3/3/4.
- Det latency v1 p99 0.249 s / max 0.25 s, except a bay2 stall (no dets arr 36.1–40.0, then backlog up to 4.36 s late).
- Shadow `v2-shadow` (bay6) uses a different schema (objects/label/score/box_xyxy); 9 shadow pours.
- 5 malformed lines (seq 1490, 3232, 4685, 5832, 7078); the 4 parseable ones arrive just BEFORE the genuine det for the same frame → latest valid per frame wins.
- 208 boxes reach into the 26 px stamp strip → overlay must clip. Stamp is machine-readable (tools/stamp.mjs) — QA can read sync automatically.
- bay3 gap 20–28 s; pour p-bay3-002 lies wholly in it and counts (verdict ok). frame_idx is file-relative → match on t.
- VP9, keyframe 1.0 s, Cues before first cluster. No throttle/added/removed in train_01 → those paths only testable synthetically.
- Risk: 6 held-open live video requests + SSE + manifest poll > Chromium's 6 conns/host (HTTP/1.1 only).
- Proposed: D-001 delay 0.5 s · D-002 drop malformed whole, latest valid per frame · D-003 no drawing over strip · D-004 v1 primary, shadow hidden · D-005 match within 1.5× det cadence · D-006 counts on arrival · D-007 gap pours count, flagged · D-008 "detector late" state.
- Open questions for PJ are in docs/RECON.md (all have a PROPOSED default; proceeding on them).

## CP0 · Setup — done

- Node v25.4.0 (≥ 20 ok). Agent kit copied into the take-home root (it was a sibling folder); brief extracted to docs/INSTRUCTIONS.txt.
- `wall/` was not its own repo (it sat inside the parent `peritas` repo with no commits): `git init -b main` in wall/, first commit = starter as provided.
- .gitignore: the starter's `.env*` rule also ignored `.env.example`; added `!.env.example` and an explicit `.env.local`.
- `npm install && npm run build` clean. server.js running in the background on :8765 with `--app ./out` (log: tools/out/server.log).
- Smoke: /manifest 200 (6 streams), /events?since=-1 streams from seq 1, bay1 range read 206, bay5 503 (unavailable_until 6 s), /app/ 200.
- t0_ms of this server run: 1796068275138 (changes on every plain restart).
