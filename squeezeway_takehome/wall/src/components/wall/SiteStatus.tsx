"use client";

import { useEffect, useRef, useState } from "react";
import { Maximize, Minimize } from "lucide-react";
import { useShallow } from "zustand/react/shallow";
import { Button } from "@/components/ui/button";
import { Segmented } from "@/components/ui/segmented";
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

/** Returns `value` once it has stopped changing for `ms`, so the summary line doesn't flicker.
 *  A value that keeps changing still lands within `maxMs`, so the line can't get stuck on an old
 *  message. Values are compared with ===, hence strings or numbers only. */
function useSettled<T extends string | number>(value: T, ms: number, maxMs = 3000): T {
  const [v, setV] = useState(value);
  const firstChange = useRef<number | null>(null);
  useEffect(() => {
    if (value === v) {
      firstChange.current = null;
      return;
    }
    firstChange.current ??= Date.now();
    const wait = Math.max(0, Math.min(ms, firstChange.current + maxMs - Date.now()));
    const t = setTimeout(() => setV(value), wait);
    return () => clearTimeout(t);
  }, [value, v, ms, maxMs]);
  return v;
}

const fmt = (t: number) => {
  if (!Number.isFinite(t)) return "--:--";
  const s = Math.max(0, t);
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${(s % 60).toFixed(1).padStart(4, "0")}`;
};

/** A "bay5 · Camera down" entry for each active bay in warn or bad, worst first, then in grid
 *  order. Returns a new array each time, so use it with useShallow. */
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

/** The page header: brand and site, the day's total, bay health, site time and the controls.
 *  There's no separate app bar, so everything that would live in one lives here. */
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
  // Name at most 3 so the line doesn't wrap on a 1366-wide laptop; the tiles show the rest.
  const troubleNow = serverDown
    ? ""
    : troubleList.slice(0, 3).join("  ·  ") +
      (troubleList.length > 3 ? `  · +${troubleList.length - 3} more` : "");
  // The live count and the trouble names settle together (for 1 s), so we never show
  // "6 of 6 live" next to "bay5 · Camera down" because one caught up before the other.
  const settled = useSettled(`${sum.live}|${sum.bays}|${troubleNow}`, 1000);
  const [liveS, baysS, trouble] = (() => {
    const [a, b, ...rest] = settled.split("|");
    return [Number(a), Number(b), rest.join("|")] as const;
  })();
  const anyBad = /Camera down|Video error/.test(trouble);
  const t = useSiteClock();
  const bad = stream.malformed + stream.unknownType;

  let line: { text: string; cls: string };
  if (serverDown) line = { text: "Site server unreachable", cls: "text-bad" };
  else if (baysS === 0) line = { text: "Waiting for bays", cls: "text-muted-foreground" };
  else if (trouble)
    line = { text: `${liveS} of ${baysS} live`, cls: anyBad ? "text-bad" : "text-warn" };
  else if (liveS === baysS) line = { text: `All ${baysS} live`, cls: "text-ok" };
  else if (liveS === 0) line = { text: "No live footage", cls: "text-muted-foreground" };
  else line = { text: `${liveS} of ${baysS} live`, cls: "text-muted-foreground" };

  return (
    <header className="flex shrink-0 items-stretch overflow-hidden rounded-2xl border border-border bg-card">
      <div className={cn("flex shrink-0 items-center gap-3", desk ? "px-3 py-2" : "px-5 py-3")}>
        <div
          className={cn(
            "flex items-center justify-center rounded-xl bg-site-accent font-black text-primary-foreground shadow-[0_0_24px_-6px_var(--site-accent)]",
            desk ? "size-8 text-base" : "size-11 text-2xl",
          )}
          aria-hidden
        >
          S
        </div>
        <div className="flex flex-col gap-1 leading-none">
          <span className={cn("font-extrabold tracking-tight", desk ? "text-base" : "text-xl")}>
            Squeezeway
          </span>
          <span className={cn("caps", desk ? "text-[0.6rem]" : "text-xs")}>
            {site ?? "Connecting…"}
          </span>
        </div>
      </div>

      <Stat label="Cups today" desk={desk}>
        <span data-site-total={sum.totalCups}>{sum.totalCups}</span>
      </Stat>

      <Stat label="Bays" desk={desk} className="min-w-0 flex-1">
        <span className="flex min-w-0 items-baseline gap-x-4">
          <span className={cn("shrink-0", line.cls)}>{line.text}</span>
          {trouble && (
            <span
              className={cn(
                "truncate font-bold",
                desk ? "text-sm" : "text-xl",
                anyBad ? "text-bad" : "text-warn",
              )}
            >
              {trouble}
            </span>
          )}
          {desk && bad > 0 && (
            <span
              className="shrink-0 rounded-full border border-border bg-inset px-2 py-0.5 text-[0.7rem] font-semibold text-muted-foreground"
              title={stream.recentBad.map((b) => `#${b.seq}: ${b.reason}`).join("\n")}
            >
              {bad} bad record{bad === 1 ? "" : "s"} skipped
            </span>
          )}
        </span>
      </Stat>

      <div
        className={cn(
          "flex shrink-0 items-center border-l border-border",
          desk ? "gap-3 px-3" : "gap-4 px-5",
        )}
      >
        {desk && hasShadow && (
          <label className="flex cursor-pointer items-center gap-2 text-xs font-semibold text-muted-foreground">
            <Switch size="sm" checked={showShadow} onCheckedChange={(v: boolean) => onShadow(v)} />
            <span>
              Shadow boxes{" "}
              <span
                className="inline-block size-2 rounded-full bg-det-shadow align-middle"
                aria-hidden
              />
            </span>
          </label>
        )}
        <div
          className={cn(
            "flex flex-col items-center rounded-xl border border-border bg-inset leading-none",
            desk ? "gap-1 px-3 py-1.5" : "gap-1.5 px-4 py-2",
          )}
        >
          <span
            className={cn("font-mono font-extrabold tabular-nums", desk ? "text-xl" : "text-4xl")}
          >
            {fmt(t)}
          </span>
          <span className={cn("caps", desk ? "text-[0.55rem]" : "text-[0.65rem]")}>
            showing site time
          </span>
        </div>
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
          <Segmented
            aria-label="View"
            value={desk ? "desk" : "wall"}
            onChange={onToggle}
            options={[
              { value: "wall", label: "Wall", title: "Big counts, for the wall display" },
              {
                value: "desk",
                label: "Desk",
                title: "Detail and the settle table, for the laptop",
              },
            ]}
          />
        </div>
      </div>
    </header>
  );
}

/** One stat cell in the header: a caps label over a big tabular number, with a divider on its left. */
function Stat({
  label,
  desk,
  className,
  children,
}: {
  label: string;
  desk: boolean;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div
      className={cn(
        "flex flex-col justify-center border-l border-border",
        desk ? "gap-1 px-4 py-2" : "gap-2 px-6 py-3",
        className,
      )}
    >
      <span className={cn("caps", desk ? "text-[0.6rem]" : "text-xs")}>{label}</span>
      <span
        className={cn(
          "leading-none font-extrabold tracking-tight tabular-nums",
          desk ? "text-2xl" : "text-5xl",
        )}
      >
        {children}
      </span>
    </div>
  );
}
