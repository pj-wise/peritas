"use client";

import { useShallow } from "zustand/react/shallow";
import { useWall } from "@/lib/runtime";
import { selectBay, selectCounts, selectRemovedBayIds } from "@/lib/selectors";

function RemovedBay({ id }: { id: string }) {
  const n = useWall(selectCounts(id)).counted;
  const at = useWall(selectBay(id))?.removedAt ?? null;
  return (
    <span className="rounded-md bg-muted px-2 py-0.5">
      {id} · <span data-bay={id} data-count={n} className="font-semibold text-foreground tabular-nums">{n}</span> {n === 1 ? "cup" : "cups"}
      {at != null && ` · off at ${at.toFixed(0)} s`}
    </span>
  );
}

/** Removed bays leave the grid but keep their count: the host is paid on it. */
export function RemovedBays() {
  const ids = useWall(useShallow(selectRemovedBayIds));
  if (!ids.length) return null;
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
      <span className="font-semibold uppercase tracking-wide">Removed</span>
      {ids.map((id) => <RemovedBay key={id} id={id} />)}
    </div>
  );
}
