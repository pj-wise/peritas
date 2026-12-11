# Handoff: where the take-home stands (2 Dec 2026)

Read this first on a new machine, together with AGENTS.md / CLAUDE.md (rules) and docs/STATUS.md (checkpoints).

## Done

- All phases 0–7 complete. Wall builds, counts match ground truth on every recording (incl. reloads), bays in step within ±2 frames at the 1.0 s delay, survives server restart / 503s / slow uplink / bay churn / malformed records. 120 vitest tests pass.
- UI polish (wall commit 5b7b5cd): picture-sized tiles, tinted headers + named trouble bays in the status line, server-outage banner with frozen counts, full-screen button, desk bay focus, settle CSV, shadow-model toggle, cameras retry as soon as the server returns.
- NOTES.md drafted (~2,200 words) from the PROPOSED decisions.

## Still for PJ

1. Confirm/reject the 36 PROPOSED decisions (checklist at top of docs/STATUS.md; details in docs/DECISIONS.md). Flag: D-106 (junk-timed pours not counted, differs from a naive count), D-205 (1.0 s delay), D-003 is stale (superseded by D-302).
2. Rejected decisions come out of NOTES.md.
3. NOTES.md TODO(PJ): the draft banner, keep or strip QA hooks (`window.__wall`, `?delay=`, `?fixture=`), Time Spent.
4. Trim NOTES.md toward "a page or two".
5. Hand in: zip wall/ (without node_modules, out, .next) + NOTES.md.

## Repo notes

- In this monorepo, wall/ is committed as plain files. On the original machine wall/ is also its own local git repo (18+ commits); that history is not in this repo.
- tools/recordings/ (synthetic QA recordings, ~200 MB) is gitignored; regenerate with tools/qa/make-recording.mjs.

## Run

```
cd squeezeway_takehome/wall && npm install && npm run build
node ../server.js --data ../data/train_01 --app ./out     # http://localhost:8765/app/
cd ../tools/qa && npm install && npx playwright install chromium   # QA scripts
```

With the "Restart day" button (dev only, D-410): run the helper instead of server.js; it runs server.js for you.

```
cd squeezeway_takehome && node tools/dev/site-control.mjs   # server.js on :8765, control on :8766
cd wall && npm run dev                                      # http://localhost:3000/app/ shows the button
# built wall with the button: http://localhost:8765/app/?control=1
```

`wall/.env.local` (NEXT_PUBLIC_SITE_API) and `wall/.env.development.local` (NEXT_PUBLIC_SITE_CONTROL) are gitignored: recreate them on a new machine. Never run `npm run build` while `npm run dev` is running: both write `.next`. Leave `.env.development.local` out of the hand-in zip.
