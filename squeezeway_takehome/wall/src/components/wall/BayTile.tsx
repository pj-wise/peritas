"use client";

import { memo, useEffect, useRef, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { useWall } from "@/lib/runtime";
import { selectBay, selectCounts, selectTileHealth } from "@/lib/selectors";
import type { Bay, BayCounts, TileHealth } from "@/lib/contracts";
import { cn } from "@/lib/utils";
import { BayVideo } from "./BayVideo";
import { DetectionOverlay } from "./DetectionOverlay";
import { HealthPill, useDebouncedHealth } from "./HealthPill";
import { useServerDown } from "./useHeld";

/** Largest box of aspect `a` that fits the element: the whole camera frame, never cropped. */
function useContainBox(a: number) {
  const ref = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState({ w: 0, h: 0 });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => {
      const { width, height } = e.contentRect;
      const w = Math.min(width, height * a);
      setBox({ w: Math.floor(w), h: Math.floor(w / a) });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [a]);
  return { ref, box };
}

function CountFlash({
  counts,
  bayId,
  stale,
}: {
  counts: BayCounts;
  bayId: string;
  stale: boolean;
}) {
  const prev = useRef(counts.counted);
  const [flash, setFlash] = useState<"up" | "down" | null>(null);
  useEffect(() => {
    if (counts.counted === prev.current) return;
    setFlash(counts.counted > prev.current ? "up" : "down");
    prev.current = counts.counted;
    const t = setTimeout(() => setFlash(null), 1600);
    return () => clearTimeout(t);
  }, [counts.counted]);
  return (
    <span
      data-bay={bayId}
      data-count={counts.counted}
      className={cn(
        // Only the digits change colour (no box behind them): a new cup glows orange, a void goes red.
        "inline-block min-w-[2ch] text-right font-extrabold tracking-tight leading-none tabular-nums transition-[color,text-shadow] duration-700",
        flash === "up" &&
          "text-site-accent [text-shadow:0_0_0.35em_color-mix(in_oklab,var(--site-accent)_45%,transparent)]",
        flash === "down" && "text-bad",
        stale && "opacity-50",
      )}
      title={stale ? "Site server unreachable: count as of the last update" : undefined}
    >
      {counts.counted}
    </span>
  );
}

/** Side-column layout: the count column's width as a fraction of the picture's width. */
export const SIDE_K = 0.26;

export const BayTile = memo(function BayTile({
  id,
  desk,
  showShadow,
  focused,
  onFocus,
  side = false,
}: {
  id: string;
  desk: boolean;
  showShadow: boolean;
  focused: boolean;
  onFocus: (id: string) => void;
  /** Put the count in a column beside the picture instead of a footer under it. BayGrid decides. */
  side?: boolean;
}) {
  const bay = useWall(selectBay(id)) as Bay;
  const counts = useWall(selectCounts(id));
  const stale = useServerDown();
  const raw = useDebouncedHealth(useWall(useShallow(selectTileHealth(id))));
  // During a server outage the banner says so once, and the tiles go quiet grey instead of
  // every one of them turning red with "Video error".
  const health: TileHealth =
    stale && raw.level !== "idle"
      ? { level: "idle", label: "Offline", detail: "Waiting for the site server", since: raw.since }
      : raw;
  // Only draw boxes while there's a picture under them, so none are left behind on a hidden or frozen video.
  const picture = useWall((s) => {
    const v = s.video[id]?.state;
    return v === "live" || v === "buffering" || v === "behind";
  });
  const { ref, box } = useContainBox(bay.width / bay.height);
  const troubled = health.level === "bad" || health.level === "warn";

  return (
    <section
      className={cn(
        "@container flex h-full min-h-0 min-w-0 flex-col overflow-hidden rounded-2xl border border-border bg-card transition-shadow",
        health.level === "bad"
          ? "border-bad/70 ring-2 ring-bad/50"
          : health.level === "warn"
            ? "border-warn/60 ring-2 ring-warn/40"
            : "",
        focused && "ring-2 ring-site-accent",
      )}
      aria-label={`Bay ${bay.id}`}
    >
      {/* Trouble tints the whole header band, so you can pick out the bad tile from across the room. */}
      <header
        className={cn(
          "flex items-center justify-between gap-2 border-b border-border px-[2.5cqw] py-[1.1cqw] transition-colors duration-500",
          health.level === "bad" && "bg-bad/15",
          health.level === "warn" && "bg-warn/10",
        )}
      >
        {desk ? (
          <button
            type="button"
            onClick={() => onFocus(bay.id)}
            className="truncate rounded text-left text-[clamp(1rem,5cqw,2.4rem)] leading-tight font-extrabold tracking-tight hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            title="Show this bay's events"
          >
            {bay.id}
          </button>
        ) : (
          <h2 className="truncate text-[clamp(1rem,5cqw,2.4rem)] leading-tight font-extrabold tracking-tight">
            {bay.id}
          </h2>
        )}
        <HealthPill health={health} className="text-[clamp(0.75rem,3.2cqw,1.5rem)]" />
      </header>

      {side ? (
        <div className="flex min-h-0 flex-1">
          {renderVideo()}
          <aside
            style={{ width: `${(SIDE_K / (1 + SIDE_K)) * 100}%` }}
            className="flex shrink-0 flex-col items-end justify-center gap-[1.2cqw] border-l border-border px-[1.6cqw] text-right"
          >
            <CountBlock counts={counts} bayId={bay.id} stale={stale} desk={desk} side />
          </aside>
        </div>
      ) : (
        <>
          {renderVideo()}
          <footer className="flex items-center justify-between gap-2 border-t border-border px-[2.5cqw] py-[0.8cqw]">
            <CountBlock counts={counts} bayId={bay.id} stale={stale} desk={desk} />
          </footer>
        </>
      )}
    </section>
  );

  function renderVideo() {
    return (
      <div
        ref={ref}
        className="relative flex min-h-0 min-w-0 flex-1 items-center justify-center bg-inset"
      >
        {box.w > 0 && (
          <div className="relative" style={{ width: box.w, height: box.h }}>
            <BayVideo bay={bay} />
            {picture && !stale && <DetectionOverlay bay={bay} showShadow={showShadow} />}
            {!picture && health.level !== "ok" && health.level !== "warn" && (
              // Only shown when there's no live picture, and placed well below the frame-stamp strip.
              <div className="pointer-events-none absolute inset-x-0 top-1/3 flex flex-col items-center gap-1 text-center">
                <span
                  className={cn(
                    "rounded-lg border border-border bg-card/90 px-3 py-1 text-[clamp(0.9rem,4.5cqw,2rem)] font-bold",
                    troubled ? "text-bad" : "text-muted-foreground",
                  )}
                >
                  {health.label}
                </span>
                {health.detail && (
                  <span className="rounded-md bg-card/90 px-2 text-[clamp(0.7rem,2.8cqw,1.2rem)] font-medium text-muted-foreground">
                    {health.detail}
                  </span>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    );
  }
});

/** The "Cups" label, the count and the detail line, either in the footer or in the side column. */
function CountBlock({
  counts,
  bayId,
  stale,
  desk,
  side = false,
}: {
  counts: BayCounts;
  bayId: string;
  stale: boolean;
  desk: boolean;
  side?: boolean;
}) {
  const detail = desk ? (
    // Desk detail as small chips: cup sizes first, then voids, open verdicts and shadow pours.
    <span
      className={cn(
        "flex min-w-0 flex-wrap gap-1 text-[0.7rem] font-bold tabular-nums",
        side && "justify-end",
      )}
    >
      <Chip>S {counts.bySize.S}</Chip>
      <Chip>M {counts.bySize.M}</Chip>
      <Chip>L {counts.bySize.L}</Chip>
      {counts.voided > 0 && <Chip tone="bad">void {counts.voided}</Chip>}
      {counts.pendingVerdicts > 0 && <Chip tone="warn">{counts.pendingVerdicts} open</Chip>}
      {counts.shadowPours > 0 && <Chip tone="shadow">shadow {counts.shadowPours}</Chip>}
    </span>
  ) : (
    counts.lastPour && (
      <span className="truncate font-medium tabular-nums">
        last <span className="font-bold text-foreground">{counts.lastPour.size}</span> at{" "}
        {counts.lastPour.tEnd.toFixed(0)} s
      </span>
    )
  );
  const label = (
    <span
      className={cn(
        "caps",
        side ? "text-[clamp(0.6rem,1.9cqw,1rem)]" : "text-[clamp(0.6rem,2.3cqw,1rem)]",
      )}
    >
      Cups
    </span>
  );
  const count = (
    <div
      className={cn(
        "flex leading-none",
        side ? "text-[clamp(2rem,9cqw,6rem)]" : "text-[clamp(2.25rem,12cqw,7rem)]",
      )}
    >
      <CountFlash counts={counts} bayId={bayId} stale={stale} />
    </div>
  );
  if (side)
    return (
      <>
        {label}
        {count}
        <div className="max-w-full text-[clamp(0.7rem,2.1cqw,1.1rem)] leading-snug text-muted-foreground">
          {detail}
        </div>
      </>
    );
  return (
    <>
      <div className="flex min-w-0 flex-col gap-[0.6cqw] text-[clamp(0.7rem,2.7cqw,1.2rem)] leading-snug text-muted-foreground">
        {label}
        {detail}
      </div>
      {count}
    </>
  );
}

const CHIP = {
  plain: "border-border text-foreground/80",
  bad: "border-bad/40 text-bad",
  warn: "border-warn/40 text-warn",
  shadow: "border-det-shadow/40 text-det-shadow",
};

/** A small bordered tag on the inset colour, for the desk detail in the tile footer. */
function Chip({
  tone = "plain",
  children,
}: {
  tone?: keyof typeof CHIP;
  children: React.ReactNode;
}) {
  return (
    <span className={cn("rounded-md border bg-inset px-1.5 py-px leading-tight", CHIP[tone])}>
      {children}
    </span>
  );
}
