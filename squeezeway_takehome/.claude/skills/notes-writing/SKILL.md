---
name: notes-writing
description: Draft the take-home NOTES.md from the decision log, recon and QA results, in PJ's voice, using the template headings. Use at the end, or to refresh the draft after changes.
---

# NOTES.md

Graders: "This is the part that separates submissions." They read the decisions most closely: what you chose, and **a reason an operator would accept**.

## Sources (only these)

- `docs/DECISIONS.md`, **CONFIRMED entries only**
- `docs/RECON.md` for "What I Found In The Recording"
- `docs/QA.md` for how correctness was verified
- the `git log` of `wall/`

Never claim anything QA didn't verify. Unverified items go under "What I Would Do Next".

## Template (keep these headings, in this order)

1. **What I Built**: 5–8 bullets. The display delay and why. How sync works. How counts are computed. The two views.
2. **Decisions Where The Brief Was Silent**: one bullet per decision: *situation → choice → operator reason* (one line each). Lead with the biggest: delay, slow-uplink bay, removed-bay counts, malformed records, when counts change, missed frames.
3. **What I Found In The Recording**: concrete and specific (seq numbers, bays, times). Each item: what, and what the wall does about it.
4. **What I Changed Outside The Page**: sidebar, top bar, tokens added, packages added. Each with why.
5. **What I Would Do Next**: the honest list, ranked.
6. **Time Spent**: left as `TODO(PJ)`.

Add a short **How I Know It's Right** section (the brief asks for it): independent ground-truth script, vitest cases, fault drills, synthetic recordings, stamps read off screenshots.

## Voice

PJ: staff-level, first person, direct, opinionated. Dense bullets, no throat-clearing, no "leveraged" or "robust", no hedging stacks. One page to two pages max. Mark anything PJ should rephrase or confirm with `TODO(PJ)`.
