# Squeezeway agent kit

Unzip this **into the take-home root** (the folder with `server.js`, `data/`, `wall/`). Then:

```
squeezeway_takehome/
├── AGENTS.md                 shared brief (Cursor reads it natively)
├── CLAUDE.md                 Claude Code lead instructions (imports AGENTS.md)
├── KICKOFF_CLAUDE_CODE.md    paste into Claude Code
├── KICKOFF_CURSOR.md         paste into Cursor after Claude Code's CP2
├── .claude/
│   ├── settings.json         auto-approve everything; server.js and data/train_01 write-protected
│   ├── skills/               7 domain skills (the actual knowledge)
│   └── agents/               7 subagents
├── .cursor/rules/            6 scoped rules pointing at the skills
└── docs/DECISIONS.md         decision log (agents propose, you confirm)
```

The agent config sits at the root, **outside `wall/`**, so it doesn't end up in the submission.

## Who does what

| Phase | Tool · agent | Output |
|---|---|---|
| 1 Recon | Claude Code · recon-analyst | RECON.md, ground-truth counts |
| 2 Contracts | Claude Code · lead | contracts.ts, fixtures |
| 3 Engine | Claude Code · stream-engineer | SSE, counting, store |
| 3 Video | Claude Code · video-sync-engineer | clock, sync, faults |
| 3–5 UI | **Cursor** (you) | page, grid, tiles, feed, shell |
| 4 Overlay | Claude Code · overlay-engineer | boxes on the right frame |
| 6 QA | Claude Code · qa-fault-tester | synthetic recordings, QA.md |
| 7 Notes | Claude Code · notes-writer → you | NOTES.md |

## Auto-approve

- **Claude Code:** `.claude/settings.json` sets bypass mode. Start with `claude --dangerously-skip-permissions` if it still prompts.
- **Cursor:** auto-run is an app setting, not a project file. Turn it on under Cursor Settings → Agents → Auto-Run (run everything) for this workspace.
