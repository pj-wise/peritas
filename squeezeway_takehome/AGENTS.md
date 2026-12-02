# Squeezeway Site Wall — shared agent brief

Read by Cursor (natively) and Claude Code (imported from CLAUDE.md). This is the single source of truth for every agent. Domain detail lives in `.claude/skills/*/SKILL.md`; read the one for your area before editing.

## Context

- Take-home for Peritas, done by PJ Wise (staff-level frontend). Budget: **4 hours total**. Do not gold-plate.
- Scored in this order: (1) pass/fail: builds, every bay shown, counts right, bays in step, survives every Default; (2) watched at 1920x1080 from 3 m and 1366x768 up close; (3) NOTES.md decisions; (4) live walkthrough.
- Graders run the wall against **hidden recordings**: longer, more bays, other ids, other faults. Anything that only works on train_01 is a failure.

## Layout (take-home root)

| Path | What | Who may edit |
|---|---|---|
| `server.js` | site server | **nobody** |
| `data/train_01/` | recording: `manifest.json`, `events.jsonl`, `faults.json`, `streams/*.webm` | **nobody** |
| `wall/` | the submission (Next.js app router + Tailwind + shadcn on Base UI). Its own git repo | owners below |
| `tools/` | our scripts: ground truth, QA, synthetic recordings. Not submitted | recon, qa |
| `docs/` | `RECON.md`, `DECISIONS.md`, `QA.md`. Raw material for NOTES.md. Not submitted | all (append) |
| `NOTES.md` | submission writeup | notes-writer, then PJ |

`events.jsonl` line format: `{"seq":N,"arr":T}<TAB><record JSON as sent>`. `arr` = site time the server sends it.

## Hard rules

1. Never edit `server.js` or anything in `data/train_01/`. Synthetic recordings go in `tools/recordings/<name>/`.
2. **No special cases.** No bay ids, pour ids, times, counts, durations, resolutions, fps or bay counts in code. Everything comes from `/manifest` and `/events`. Test each literal: "does this still work with 11 bays called `kiosk-a`… at 1280x720 for 40 minutes?"
3. Keep the three static-export settings in `wall/next.config.ts` exactly as they are. We serve `out/` under `/app`.
4. shadcn components here use **Base UI**: use the `render` prop, never `asChild`.
5. Every colour and control comes from `wall/src/app/globals.css` tokens (`--det-cup`, `--det-hand`, `--det-shadow`, `--label-bg`, `--ok`, `--warn`, `--bad`, `--site-accent`, plus the shadcn theme) and `wall/src/components/ui`. Adding a token or component is fine: add it there and log why in `docs/DECISIONS.md`.
6. New npm packages: allowed, logged with a reason. Nothing that needs a service, account or server.
7. **Never crash.** Bad input is dropped and counted, never thrown. Each bay tile sits behind its own error boundary, so one broken bay never takes the others down.
8. Each bay's cup count lives in an element with `data-bay="<id>"` and `data-count="<n>"`.
9. Show each camera's **whole** frame (no cropping). The pink-edged frame-stamp strip along the top of every frame stays **visible and uncovered**: no boxes, labels or badges over it.
10. Scored in Chromium. Test there.
11. Every judgment call goes in `docs/DECISIONS.md` as **PROPOSED**. PJ flips it to CONFIRMED. Never bury a decision in code.

## Running

```bash
cd wall && npm install && npm run build
node ../server.js --data ../data/train_01 --app ./out          # http://localhost:8765/app/
# dev: cp .env.example .env.local && npm run dev   (dev server talks to server.js on 8765)
# restart drill: read t0_ms from /manifest, kill server, restart with --t0 <t0_ms>
```

Run long-lived processes in the background. Restarting the server **without** `--t0` restarts the recording from zero.

## Domain facts every agent needs

- **Site time** is the server's clock: `(serverNow - t0_ms) / 1000`. The browser clock is not trusted. Never derive site time from `Date.now()` alone.
- **In step** means every bay shows the frame for the same site time, equal to `siteNow - DELAY`, with one DELAY shared by all bays. Graders check it by reading the burned-in stamp off the screen.
- **Segments:** file time `file_t` ↔ site time `site_t` for `duration` s. Several segments per stream are possible. Between segments there is no footage.
- **Cameras are live:** bytes past "now" wait. A camera can answer 503 + Retry-After for a while, and its uplink can be slower than its bitrate.
- **Detections** arrive 50–500 ms after their frame, in bursts, out of order, sometimes missing, sometimes absent for seconds. `t` (site time) is authoritative; `frame_idx`/fps are nominal.
- **bbox** is in model-input space: the frame letterboxed into `model_input` (320x320 in train_01; read it from the manifest).
- **Cups:** pours from the primary model only (`v1` per Defaults; shadow models are other ids). A pour whose effective verdict is `void` is not a cup. The effective verdict is the one with the greatest `decided_at`, not the last to arrive. Verdicts arrive in any order, can precede their pour, and the desk changes its mind.
- **Bays** can be added and removed while the wall is open.
- **The wall** can be opened or reloaded at any point. `/events` with no `since` sends **no backlog**, so the wall must request history.
- **The server** drops SSE clients on purpose (`disconnect_every`) and can restart; site time and seq carry on.
- **Records can be malformed** ("anything you would not trust from a device in a mall").

## Module ownership (parallel agents must not collide)

| Area | Paths in `wall/src/` | Owner |
|---|---|---|
| Contracts + fixtures | `lib/contracts.ts`, `lib/fixtures/**` | lead (Claude Code main) |
| Event stream, parsing, counting, store | `lib/events/**`, `lib/store/**` | stream-engineer |
| Site clock, segment mapping, video sync | `lib/clock/**`, `lib/video/**`, `components/wall/BayVideo.tsx` | video-sync-engineer |
| Detection overlay | `lib/overlay/**`, `components/wall/DetectionOverlay.tsx` | overlay-engineer |
| Page, layout, shell, tokens, every other wall component | `app/**`, `components/wall/**` (except the two above), `components/ui/**`, `app/globals.css`, shell components | wall-ui-designer (Cursor by default) |
| QA tooling, synthetic recordings | `tools/qa/**`, `tools/recordings/**`, `docs/QA.md` | qa-fault-tester |

To change another owner's file, or `contracts.ts`, write the change request in `docs/DECISIONS.md` under "Contract changes" and tell the lead.

## Decision log format (`docs/DECISIONS.md`)

```
## D-007 Display delay — PROPOSED
Situation: detections arrive up to 500 ms after their frame; footage exists only up to now.
Choice: show every bay 0.75 s behind site time.
Operator reason: boxes are on the right frame and the wall still feels live; under a second behind is invisible to someone walking past.
Owner: video-sync-engineer · Evidence: RECON.md det latency p99 = 0.48 s
```

## Commits

Commit inside `wall/` after each working step, with small conventional messages (`feat(events): backfill from since=-1`). `tools/` and `docs/` are not in the wall repo.
