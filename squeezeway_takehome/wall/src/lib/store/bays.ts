// Bay lifecycle helpers shared by the manifest diff (store) and stream_added /
// stream_removed records (event reducer). Pure: each returns a new bays record.

import type { Bay, BayId, SiteTime, StreamSpec } from "../contracts";

function nextOrder(bays: Record<BayId, Bay>): number {
  let max = -1;
  for (const b of Object.values(bays)) if (b.order > max) max = b.order;
  return max + 1;
}

function sameSpec(b: Bay, s: StreamSpec): boolean {
  return (
    b.url === s.url &&
    b.width === s.width &&
    b.height === s.height &&
    b.fps === s.fps &&
    JSON.stringify(b.segments) === JSON.stringify(s.segments)
  );
}

/** Adds a new bay (appended), revives a removed one, or refreshes an active one's spec. */
export function upsertBay(
  bays: Record<BayId, Bay>,
  spec: StreamSpec,
  addedAt: SiteTime | null,
): { bays: Record<BayId, Bay>; change: "added" | "revived" | "updated" | "none" } {
  const prev = bays[spec.id];
  const fields = {
    url: spec.url,
    width: spec.width,
    height: spec.height,
    fps: spec.fps,
    segments: spec.segments,
  };
  if (!prev) {
    const bay: Bay = {
      id: spec.id,
      ...fields,
      lifecycle: "active",
      order: nextOrder(bays),
      addedAt,
      removedAt: null,
    };
    return { bays: { ...bays, [spec.id]: bay }, change: "added" };
  }
  if (prev.lifecycle === "removed") {
    return {
      bays: {
        ...bays,
        [spec.id]: { ...prev, ...fields, lifecycle: "active", addedAt, removedAt: null },
      },
      change: "revived",
    };
  }
  if (sameSpec(prev, spec)) return { bays, change: "none" };
  return { bays: { ...bays, [spec.id]: { ...prev, ...fields } }, change: "updated" };
}

/** Marks a bay removed. Keeps it (and, elsewhere, its counts). Unknown or already removed: no-op. */
export function removeBay(
  bays: Record<BayId, Bay>,
  id: BayId,
  removedAt: SiteTime | null,
): { bays: Record<BayId, Bay>; changed: boolean } {
  const prev = bays[id];
  if (!prev) return { bays, changed: false };
  if (prev.lifecycle === "removed") {
    // Already removed (e.g. a placeholder): only fill in a missing removal time.
    if (prev.removedAt === null && removedAt !== null)
      return { bays: { ...bays, [id]: { ...prev, removedAt } }, changed: false };
    return { bays, changed: false };
  }
  return { bays: { ...bays, [id]: { ...prev, lifecycle: "removed", removedAt } }, changed: true };
}

/**
 * A bay we only know from the event backlog (its pours, or a stream_removed), because
 * it left /manifest before this page loaded. Kept as "removed" so its count stays on the
 * wall. A later manifest or stream_added revives it with the real spec.
 */
export function addPlaceholderBay(
  bays: Record<BayId, Bay>,
  id: BayId,
  removedAt: SiteTime | null,
): Record<BayId, Bay> {
  if (bays[id]) return bays;
  const bay: Bay = {
    id,
    url: "",
    width: 16,
    height: 9,
    fps: 1,
    segments: [],
    lifecycle: "removed",
    order: nextOrder(bays),
    addedAt: null,
    removedAt,
  };
  return { ...bays, [id]: bay };
}

/** Grid order after the first manifest: manifest order first, then everything else as it was. */
export function renumberManifestFirst(
  bays: Record<BayId, Bay>,
  manifestIds: readonly BayId[],
): Record<BayId, Bay> {
  const rest = Object.values(bays)
    .filter((b) => !manifestIds.includes(b.id))
    .sort((a, b) => a.order - b.order)
    .map((b) => b.id);
  const out: Record<BayId, Bay> = {};
  [...manifestIds, ...rest].forEach((id, order) => {
    const b = bays[id];
    if (b) out[id] = b.order === order ? b : { ...b, order };
  });
  return out;
}

/**
 * Primary model id from manifest.defaults. Looks for "model != X" (X is primary,
 * everything else is shadow), or "primary model is X" / "model == X". Falls back to
 * "v1", the primary model the brief names.
 */
export function primaryFromDefaults(defaults: unknown): {
  model: string;
  from: "manifest.defaults" | "fallback";
} {
  if (Array.isArray(defaults)) {
    for (const line of defaults) {
      if (typeof line !== "string") continue;
      const m =
        /\bmodel\s*!=\s*["'`]?([A-Za-z0-9._-]+)/i.exec(line) ??
        /\bprimary\s+model\s*(?:is|=|:)\s*["'`]?([A-Za-z0-9._-]+)/i.exec(line) ??
        /\bmodel\s*==\s*["'`]?([A-Za-z0-9._-]+)/i.exec(line);
      if (m) return { model: m[1], from: "manifest.defaults" };
    }
  }
  return { model: "v1", from: "fallback" };
}
