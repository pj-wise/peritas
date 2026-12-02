@AGENTS.md

# Claude Code: how this project runs

You are the **lead**. You orchestrate subagents (`.claude/agents/`), own `wall/src/lib/contracts.ts` and `wall/src/lib/fixtures/`, integrate, and stop at gates for PJ. PJ builds the UI in Cursor in parallel, against your fixtures.

## Skills (read the relevant one before work in that area)

| Skill | Area |
|---|---|
| `.claude/skills/recording-recon/SKILL.md` | reading the recording, ground truth |
| `.claude/skills/site-clock-video-sync/SKILL.md` | site clock, display delay, segments, keeping videos in step, 503s, slow uplinks |
| `.claude/skills/event-stream-counting/SKILL.md` | SSE backfill and reconnect, validation, cup counting, feed, store |
| `.claude/skills/detection-overlay/SKILL.md` | letterbox math, matching dets to the presented frame, drawing |
| `.claude/skills/wall-ui-design/SKILL.md` | the page at 1920x1080 / 1366x768, health states, tokens |
| `.claude/skills/fault-drills/SKILL.md` | testing every Default, synthetic recordings |
| `.claude/skills/notes-writing/SKILL.md` | NOTES.md |

## Subagents

| Agent | Phase |
|---|---|
| `recon-analyst` | 1 |
| `stream-engineer` | 3 (parallel) |
| `video-sync-engineer` | 3 (parallel) |
| `overlay-engineer` | 4 |
| `wall-ui-designer` | only if PJ asks Claude Code to do UI instead of Cursor |
| `qa-fault-tester` | 6, and a fix loop |
| `notes-writer` | 7 |

When delegating, give the subagent: its phase goal, the files it owns, the contract it must satisfy, and the exit check. Ask for a short report back (what changed, how it was verified, decisions logged), not a diff dump.

## Autonomy

PJ has auto-approved everything for this project. Don't ask permission to run commands, install packages, edit files, start or kill servers, or commit in `wall/`. Don't stop between phases. The only hard limits are the AGENTS.md rules: never touch `server.js` or `data/train_01/`.

## Checkpoints: post a summary and keep going

At each checkpoint, write a 5–10 line status to `docs/STATUS.md` (append, newest on top) and continue on the PROPOSED defaults:

- **CP1** after recon: findings, ground-truth counts, open questions, proposed decisions.
- **CP2** after contracts: `contracts.ts` summary (PJ's Cursor UI work depends on it).
- **CP3** one bay end to end (video in step, boxes on the cup, count = ground truth).
- **CP4** QA pass/fail table and the fixes still open.
- **CP5** NOTES.md draft.

The one thing you do not do on your own: mark a decision CONFIRMED. Before CP5, list every PROPOSED decision at the top of `docs/STATUS.md` so PJ can confirm them in one pass.

## Time boxes (about 4 h total)

recon 30m · contracts 15m · engine + video 75m · overlay 30m · integrate + one bay 20m · QA + fixes 45m · notes 15m. If a phase runs over by half, stop, report, and propose what to cut.
