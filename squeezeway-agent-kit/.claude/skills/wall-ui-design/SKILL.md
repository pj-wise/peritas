---
name: wall-ui-design
description: The wall page and shell, readable at 1920x1080 from 3 m and usable at 1366x768 up close, with clear per-bay health and no flicker, built only from the design tokens and shadcn (Base UI) primitives. Use for wall/src/app, wall/src/components (except BayVideo and DetectionOverlay), globals.css and the shell.
---

# Wall UI

Graders ask: what do you see first, can you read it from 3 m, can you tell a healthy bay from one in trouble, does anything flicker or jump.

## Two audiences, one page

**Wall, 1920x1080, from 3 m, someone walking past.**
- Video and counts dominate. Shell chrome shrinks: the sidebar collapses to icons or hides (log the change); the top bar carries the site name, site clock and a global health summary ("6 of 6 bays live · events live").
- The per-bay cup count is **huge**: roughly 72–110 px digits at 1080p, `tabular-nums`, high contrast. The bay name is readable at 3 m.
- Health is one pill per bay: colour (`--ok` / `--warn` / `--bad`) **plus** a word and an icon. Never colour alone.
- Recent events: the last ~5, large, in a side rail or bottom strip.

**Desk, 1366x768, up close, settling the day.**
- The same grid, smaller, plus detail: per-bay counted / voided / relabelled / pending / shadow-only, sizes S/M/L, lag, det latency, records skipped.
- The event feed is filterable by bay, and voids show their reason.
- A **settle table** (shadcn Table): one row per bay including removed bays, plus totals. This is what the person actually signs off on.
- Wall/Desk mode is picked by viewport and can be switched by hand (Tabs or a toggle). Log it.

## Grid

- N bays is unknown (1 to 12+). Choose cols × rows to maximise 16:9 tile area in the available space. Stable order: manifest order, added bays appended. No reshuffle when health changes.
- An added bay animates in. A removed bay shows a "Removed at 61.2 s" state with its final count, then collapses to the removed list or settle table. Its count stays visible somewhere with `data-bay` (decision logged).

## Tile anatomy

Header: bay name · health pill. Body: video + overlay at exact aspect (whole frame, never cropped). Footer: the count (`data-bay`, `data-count`), with last pour and size as secondary text. **Nothing sits on top of the video's top edge**; the frame-stamp strip must stay uncovered. Badges live in the header and footer, not over the frame.

Video states to render (from the video store): loading · live · buffering · behind (lag s) · unavailable (retrying in n s) · no footage (gap) · ended · removed · error. Plus detector `silent`.

## No flicker, no jump

- Debounce health: a warn or bad state must hold ~1 s before it shows; recovery shows after ~2 s steady.
- Fixed-width count boxes and tabular numbers, so 9→10 causes no layout shift. A soft highlight when a count changes; a different treatment when a void takes one away.
- No skeleton flashing on reconnects. Hold the last good UI and mark it stale.

## Rules

- Tokens and `components/ui` only. Need a colour that isn't there (e.g. muted removed state, count-up highlight)? Add a token in `globals.css` and log why.
- Base UI: `render` prop, never `asChild`. Add shadcn components with the CLI if missing.
- Build against `lib/fixtures` first (scenarios: all healthy, one 503, one behind, one removed, one gap, 9 bays, 2 bays). Swap in the real store when engine and video land.
- Each tile sits inside its own error boundary.
- Verify in Chromium at exactly 1920x1080 and 1366x768. Screenshot both. Then look at the 1080 one from across the room.
