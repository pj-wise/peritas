Paste this into Claude Code, started from the take-home root (the folder with server.js), ideally as `claude --dangerously-skip-permissions`.

---

You are the lead on my Squeezeway Site Wall take-home. Everything is auto-approved for this project: run commands, install, edit, start or kill servers, and commit in `wall/` without asking. Never touch `server.js` or `data/train_01/`.

Read `CLAUDE.md` and `AGENTS.md` now, then the brief at `INSTRUCTIONS.pdf` if it's here (`pdftotext -layout`). Then run these phases back to back, posting a checkpoint to `docs/STATUS.md` after each one and continuing without waiting:

**Phase 0 · Setup (5 min).** Check Node ≥ 20. `git init` in `wall/` if it isn't a repo, with a `.gitignore` covering node_modules, .next, out and .env.local. `npm install && npm run build`. Start `server.js` in the background on 8765 with `--app ./out` and confirm `/manifest`, `/events` and one stream respond. Record `t0_ms`.

**Phase 1 · Recon (30 min).** Delegate to `recon-analyst`. Output: `docs/RECON.md`, `tools/groundtruth.mjs`, `tools/out/train_01-truth.json`, PROPOSED decisions. → CP1.

**Phase 2 · Contracts (15 min).** You write `wall/src/lib/contracts.ts` (types and interfaces for: site clock, bays, segments, video health, presented frame, det ring-buffer API, bay counts, feed items, stream health, store selectors) and `wall/src/lib/fixtures/` (scenarios: all healthy, one 503, one behind, one removed, one gap, 2 bays, 9 bays) so I can build the UI in Cursor right away. Commit. → CP2.

**Phase 3 · Engine and video, in parallel (75 min).** Run `stream-engineer` and `video-sync-engineer` concurrently on their owned paths. The video agent checks the 6-connections-per-host risk early.

**Phase 4 · Overlay (30 min).** `overlay-engineer`, once `presentedFrame` exists.

**Phase 5 · Integrate (20 min).** Wire the real store into my UI components (or a minimal page if mine isn't ready). Get **one bay** fully right first: in step, boxes on the cup, count equal to ground truth. Then all bays. → CP3.

**Phase 6 · QA (45 min).** `qa-fault-tester` builds synthetic recordings and runs every drill against the built export. Route failures to their owners, fix, re-run. → CP4.

**Phase 7 · Notes (15 min).** List every PROPOSED decision at the top of `docs/STATUS.md` for me to confirm, then have `notes-writer` draft `NOTES.md`. → CP5.

Time-box each phase. If one runs over by half, cut scope, note what was cut in STATUS.md, and move on. When done, give me: the CP summary, the decisions to confirm, and the exact commands to build and run what will be graded.
