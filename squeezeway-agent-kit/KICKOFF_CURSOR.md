Paste this into Cursor Agent, with the take-home root open as the workspace. Start after Claude Code reaches CP2 (when `contracts.ts` and fixtures exist).

---

You're building the UI for my Squeezeway Site Wall take-home. Read `AGENTS.md`, then `.claude/skills/wall-ui-design/SKILL.md`, then `wall/src/lib/contracts.ts` and `wall/src/lib/fixtures/`. Follow the `.cursor/rules`. Run commands and edit files without asking.

You own `wall/src/app/**`, `wall/src/components/wall/**` (not `BayVideo.tsx` or `DetectionOverlay.tsx`), `wall/src/components/ui/**`, `globals.css` and the shell. Claude Code agents own everything under `wall/src/lib/`; don't edit it. Put requests in `docs/DECISIONS.md` under "Contract changes".

Build, in order:
1. Shell changes for wall use (collapsible sidebar; top bar with site name, site clock and a global health summary). Log each change and its reason.
2. The bay grid: maximise 16:9 tile area for N bays, stable order.
3. The bay tile: header (name, health pill), video slot (a placeholder for `BayVideo` + `DetectionOverlay`, with nothing over the top edge), footer (huge tabular count in an element with `data-bay` and `data-count`, plus the last pour).
4. Health pills for every state in the skill, debounced, colour + word + icon.
5. Event feed: large and short in wall view; filterable and detailed in desk view.
6. Settle table (desk view), including removed bays and totals.
7. Wall/Desk mode by viewport, with a manual toggle.

Use fixtures until Claude Code wires the real store. Use only tokens and `components/ui`, and Base UI's `render` prop (never `asChild`). Wrap each tile in an error boundary. After each step, check every fixture scenario in Chromium at 1920x1080 and 1366x768. Log any token, component or package you add in `docs/DECISIONS.md` with the reason. Commit in `wall/` after each step.
