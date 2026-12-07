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
import { RestartDay } from "./RestartDay";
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

/** The page header: brand and site, the day's total, bay health, site time, controls (D-411). */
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
  const site = useWall((s) => s.site);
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
  const bad = stream.malformed + stream.unknownType;

  let line: { text: string; cls: string };
  if (serverDown) line = { text: "Site server unreachable", cls: "text-bad" };
  else if (sum.bays === 0) line = { text: "Waiting for bays", cls: "text-muted-foreground" };
  else if (trouble) line = { text: `${sum.live} of ${sum.bays} live`, cls: anyBad ? "text-bad" : "text-warn" };
  else if (sum.live === sum.bays) line = { text: `All ${sum.bays} live`, cls: "text-ok" };
  else if (sum.live === 0) line = { text: "No live footage", cls: "text-muted-foreground" };
  else line = { text: `${sum.live} of ${sum.bays} live`, cls: "text-muted-foreground" };

  return (
    <header className={cn("flex items-center gap-x-10 gap-y-2", desk ? "min-h-12" : "min-h-20")}>
      <div className="flex shrink-0 items-center gap-3">
        <div
          className={cn(
            "flex items-center justify-center rounded-lg bg-site-accent font-bold text-primary-foreground",
            desk ? "size-8 text-base" : "size-12 text-2xl",
          )}
          aria-hidden
        >
          S
        </div>
        <div className="flex flex-col leading-tight">
          <span className={cn("font-semibold", desk ? "text-sm" : "text-xl")}>Squeezeway</span>
          <span className={cn("text-muted-foreground", desk ? "text-xs" : "text-base")}>{site ?? "Connecting…"}</span>
        </div>
      </div>

      <Stat label="Cups today" desk={desk}>
        <span data-site-total={sum.totalCups}>{sum.totalCups}</span>
      </Stat>

      <Stat label="Bays" desk={desk} className="min-w-0">
        <span className="flex min-w-0 items-baseline gap-x-4">
          <span className={cn("shrink-0", line.cls)}>{line.text}</span>
          {trouble && (
            <span className={cn("truncate font-medium", desk ? "text-base" : "text-2xl", anyBad ? "text-bad" : "text-warn")}>{trouble}</span>
          )}
          {desk && bad > 0 && (
            <span className="shrink-0 text-sm font-normal text-muted-foreground" title={stream.recentBad.map((b) => `#${b.seq}: ${b.reason}`).join("\n")}>
              {bad} bad record{bad === 1 ? "" : "s"} skipped
            </span>
          )}
        </span>
      </Stat>

      <div className="ml-auto flex shrink-0 items-center gap-8">
        {desk && hasShadow && (
          <label className="flex cursor-pointer items-center gap-2 text-sm text-muted-foreground">
            <Switch size="sm" checked={showShadow} onCheckedChange={(v: boolean) => onShadow(v)} />
            <span>
              Shadow boxes <span className="inline-block size-2 rounded-full bg-det-shadow align-middle" aria-hidden />
            </span>
          </label>
        )}
        <Stat label="Showing site time" desk={desk} align="end">
          <span className="font-mono">{fmt(t)}</span>
        </Stat>
        <div className="flex items-center gap-2">
          <RestartDay />
          {!desk && (
            <Button
              variant="outline"
              size="icon-sm"
              onClick={onFullscreen}
              aria-label={fullscreen ? "Exit full screen" : "Full screen"}
              title={fullscreen ? "Exit full screen" : "Full screen (for the wall display)"}
            >
              {fullscreen ? <Minimize /> : <Maximize />}
            </Button>
          )}
          <Button variant="outline" size="sm" onClick={onToggle}>
            {desk ? "Wall view" : "Desk view"}
          </Button>
        </div>
      </div>
    </header>
  );
}

/** The page's one stat style: a small-caps label over a big tabular value. Tiles and panels use the same label. */
function Stat({
  label,
  desk,
  align = "start",
  className,
  children,
}: {
  label: string;
  desk: boolean;
  align?: "start" | "end";
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div className={cn("flex flex-col gap-1", align === "end" && "items-end", className)}>
      <span className={cn("font-medium tracking-wider text-muted-foreground uppercase", desk ? "text-[0.65rem]" : "text-sm")}>{label}</span>
      <span className={cn("leading-none font-semibold tabular-nums", desk ? "text-2xl" : "text-5xl")}>{children}</span>
    </div>
  );
}
