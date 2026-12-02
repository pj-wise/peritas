"use client";

import { useEffect, useState } from "react";
import { Maximize, Minimize } from "lucide-react";
import { useShallow } from "zustand/react/shallow";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import type { WallState } from "@/lib/contracts";
import { useRuntime, useWall } from "@/lib/runtime";
import { orderedBays, selectSummary, selectStream, tileHealth } from "@/lib/selectors";
import { cn } from "@/lib/utils";
import { useServerDown } from "./useHeld";

function useSiteClock(hz = 4) {
  const { clock } = useRuntime();
  const [t, setT] = useState<number>(NaN);
  useEffect(() => {
    const id = setInterval(() => setT(clock.displayT()), 1000 / hz);
    return () => clearInterval(id);
  }, [clock, hz]);
  return t;
}

/** `value` once it has stopped changing for `ms`. The summary line never flickers. */
function useSettled<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

const fmt = (t: number) => {
  if (!Number.isFinite(t)) return "--:--";
  const s = Math.max(0, t);
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${(s % 60).toFixed(1).padStart(4, "0")}`;
};

/** "bay5 · Camera down" for each active bay in warn/bad, in grid order, worst first. Use with useShallow. */
function selectTrouble(s: WallState): string[] {
  const out: Array<[number, string]> = [];
  for (const b of orderedBays(s)) {
    if (b.lifecycle !== "active") continue;
    const h = tileHealth(b, s.video[b.id], s.detector[b.id]);
    if (h.level === "bad") out.push([0, `${b.id} · ${h.label}`]);
    else if (h.level === "warn") out.push([1, `${b.id} · ${h.label}`]);
  }
  return out.sort((a, b) => a[0] - b[0]).map(([, t]) => t);
}

export function SiteStatus({
  desk,
  onToggle,
  showShadow,
  onShadow,
  fullscreen,
  onFullscreen,
}: {
  desk: boolean;
  onToggle: () => void;
  showShadow: boolean;
  onShadow: (v: boolean) => void;
  fullscreen: boolean;
  onFullscreen: () => void;
}) {
  const sum = useWall(useShallow(selectSummary));
  const stream = useWall(selectStream);
  const hasShadow = useWall((s) => Object.values(s.counts).some((c) => c.shadowPours > 0));
  const serverDown = useServerDown();
  const troubleList = useWall(useShallow(selectTrouble));
  // At most 3 named, so the line never wraps on a 1366 laptop; the tiles show the rest.
  const trouble = useSettled(
    serverDown ? "" : troubleList.slice(0, 3).join("  ·  ") + (troubleList.length > 3 ? `  · +${troubleList.length - 3} more` : ""),
    1000,
  );
  const anyBad = /Camera down|Video error/.test(trouble);
  const t = useSiteClock();
  const big = desk ? "text-base" : "text-2xl";

  let line: { text: string; cls: string };
  if (serverDown) line = { text: "Site server unreachable", cls: "text-bad" };
  else if (sum.bays === 0) line = { text: "Waiting for bays", cls: "text-muted-foreground" };
  else if (trouble) line = { text: `${sum.live} of ${sum.bays} live`, cls: anyBad ? "text-bad" : "text-warn" };
  else if (sum.live === sum.bays) line = { text: `All ${sum.bays} bays live`, cls: "text-ok" };
  else if (sum.live === 0) line = { text: "No live footage", cls: "text-muted-foreground" };
  else line = { text: `${sum.live} of ${sum.bays} live`, cls: "text-muted-foreground" };

  return (
    <div className="flex flex-wrap items-center gap-x-6 gap-y-1">
      <div className="flex items-baseline gap-2">
        <span className={cn("font-bold tabular-nums", desk ? "text-4xl" : "text-6xl")} data-site-total={sum.totalCups}>
          {sum.totalCups}
        </span>
        <span className={cn("text-muted-foreground", !desk && "text-xl")}>cups today</span>
      </div>
      <div className={cn("flex min-w-0 flex-wrap items-baseline gap-x-3 font-semibold", big)}>
        <span className={line.cls}>{line.text}</span>
        {trouble && <span className={cn("truncate", anyBad ? "text-bad" : "text-warn")}>{trouble}</span>}
      </div>
      {desk && stream.malformed + stream.unknownType > 0 && (
        <span className="text-sm text-muted-foreground" title={stream.recentBad.map((b) => `#${b.seq}: ${b.reason}`).join("\n")}>
          {stream.malformed + stream.unknownType} bad record{stream.malformed + stream.unknownType === 1 ? "" : "s"} skipped
        </span>
      )}
      <div className="ml-auto flex items-center gap-3">
        {desk && hasShadow && (
          <label className="flex cursor-pointer items-center gap-2 text-sm text-muted-foreground">
            <Switch size="sm" checked={showShadow} onCheckedChange={(v: boolean) => onShadow(v)} />
            <span>
              Shadow model boxes <span className="inline-block size-2 rounded-full bg-det-shadow align-middle" aria-hidden />
            </span>
          </label>
        )}
        <span className={cn("text-muted-foreground", !desk && "text-lg")}>showing site time</span>
        <span className={cn("font-mono font-semibold tabular-nums", desk ? "text-xl" : "text-4xl")}>{fmt(t)}</span>
        {!desk && (
          <Button variant="outline" size="sm" onClick={onFullscreen} aria-label={fullscreen ? "Exit full screen" : "Full screen"} title={fullscreen ? "Exit full screen" : "Full screen (for the wall display)"}>
            {fullscreen ? <Minimize /> : <Maximize />}
          </Button>
        )}
        <Button variant="outline" size="sm" onClick={onToggle}>
          {desk ? "Wall view" : "Desk view"}
        </Button>
      </div>
    </div>
  );
}
