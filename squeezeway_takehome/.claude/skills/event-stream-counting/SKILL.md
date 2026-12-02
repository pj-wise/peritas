---
name: event-stream-counting
description: SSE client with full backfill, reconnect without loss or duplicates, record validation, cup counting with verdict ordering, the event feed and the wall store. Use for anything under wall/src/lib/events or wall/src/lib/store.
---

# Event stream and counting

Counts are pass/fail and the site host is paid on them. Correct beats clever.

## 1. Connection (`lib/events/sse.ts`)

- **First connect:** `/events?since=-1`. With no `since` the server sends no backlog, so a reload mid-session would start counts at zero. `since=0` would skip seq 0 because the server sends `seq > since`; check RECON for the first seq.
- Track `lastSeq`. Apply each seq once (ignore ≤ the last applied seq). Everything is idempotent.
- The server drops clients every `disconnect_every` s. Native EventSource reconnects with `Last-Event-ID`, and the server prefers that over `?since`. But when the server is **down**, EventSource can go `CLOSED` for good. Wrap it: on error with `readyState === CLOSED`, recreate it as `/events?since=${lastSeq}` with backoff 0.5 s → 5 s.
- Health: `connecting | live | reconnecting | down`, `lastMessageAt`. A planned drop reconnects in under a second, so don't show it as trouble unless it lasts more than ~2 s.
- **Backfill burst:** thousands of records arrive at once. Parse them all, apply in one batch, notify subscribers once per animation frame. Never re-render React per record.

## 2. Validation (`lib/events/parse.ts`)

- `JSON.parse` in try/catch, then hand-written guards per type (or zod; log it if added).
- Reject: missing or ill-typed fields, non-finite numbers, empty ids, bbox that isn't 4 finite numbers or has x2 ≤ x1 / y2 ≤ y1, negative times. Bad boxes are dropped individually while keeping the record's good boxes.
- Unknown `type` → ignored (counted separately from malformed).
- Records for streams not in the manifest yet → keep them (a `stream_added` may follow); don't render until the bay exists.
- Counters: `malformed`, `unknownType`, plus the last few bad seqs for the laptop view. Proposed: the operator sees a quiet "N records skipped" in stream health, never an alarm. Log it.

## 3. Counting (`lib/events/reducer.ts`, pure, unit-tested)

```
pours:    Map<pourId, Pour>          // first seen wins; log conflicting duplicates
verdicts: Map<pourId, Verdict[]>     // stored independently: a verdict may arrive before its pour
effective(pourId) = max by decided_at, tie → higher seq
isCup(p) = p.model === PRIMARY && effective(p.id)?.status !== 'void'
```

- `PRIMARY`: take it from `manifest.defaults` if declared; otherwise `'v1'` per the brief's Defaults. Log which.
- The latest decision wins, whatever arrived last: void → relabel means it counts again. Any non-void status counts.
- `relabel` changes size, not count. Keep `bySize` with the relabelled size.
- Per bay expose: `counted`, `voided`, `relabeled`, `pendingVerdicts`, `shadowPours`, `bySize`.
- **Removed bay:** keep its count; the host is paid on it. How the UI shows it is a UI decision, logged.
- **When the number changes:** as the record arrives (proposed). Alternative: gate it to `displayT ≥ t_end` so the number moves with the video. Log the choice.

## 4. Feed

Pours (bay, size, site time, shadow badge if not primary), verdicts (void + reason, relabel old→new, changed mind), stream added/removed, and camera health transitions from the video store. Newest first, capped at about 200 kept and 50 rendered.

## 5. Store (`lib/store/`)

- zustand (vanilla store plus React selectors) or similar. Log it.
- **Detections never go through React state.** Put them in per-bay ring buffers (`lib/overlay` owns the API; you feed it), sorted by `t`, pruned past `displayT - 10 s`.
- Bays: manifest order, added bays appended, removed bays marked (not deleted).
- `sessionReset` from the clock → wipe everything and reconnect with `since=-1`.

## 6. Tests (vitest)

Verdict ordering by decided_at vs arrival; void→relabel→void; verdict before pour; verdict for an unknown pour; duplicate pour; shadow excluded; every malformed line from RECON; reconnect replay (same seqs twice → same counts); reload at mid-session equals the ground-truth timeline at that `arr`.

## Exit check

On train_01, counts equal `tools/out/train_01-truth.json` at the end **and** after a reload at about 30 s, 45 s and 80 s. No duplicates across a planned drop or a server restart.
