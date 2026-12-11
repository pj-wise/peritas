"use client";

import { useShallow } from "zustand/react/shallow";
import { useWall } from "@/lib/runtime";
import { selectBay, selectCounts, selectRemovedBayIds } from "@/lib/selectors";

function RemovedBay({ id }: { id: string }) {
  const n = useWall(selectCounts(id)).counted;
  const at = useWall(selectBay(id))?.removedAt ?? null;
  return (
    <span className="rounded-lg border border-border bg-card px-2 py-0.5 font-medium">
      {id} ·{" "}
      <span data-bay={id} data-count={n} className="font-extrabold text-foreground tabular-nums">
        {n}
      </span>{" "}
      {n === 1 ? "cup" : "cups"}
      {at != null && ` · off at ${at.toFixed(0)} s`}
    </span>
  );
}

/** Removed bays leave the grid but their counts stay on screen, because the host is still paid on them. */
export function RemovedBays() {
  const ids = useWall(useShallow(selectRemovedBayIds));
  if (!ids.length) return null;
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
      <span className="caps text-xs">Removed</span>
      {ids.map((id) => (
        <RemovedBay key={id} id={id} />
      ))}
    </div>
  );
}
