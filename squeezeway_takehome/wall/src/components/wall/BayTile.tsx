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

function CountFlash({ counts, bayId, stale }: { counts: BayCounts; bayId: string; stale: boolean }) {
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
        // The digits change colour, not a box behind them: a new cup glows brand orange, a void goes red.
        "inline-block min-w-[2ch] text-right font-bold leading-none tabular-nums transition-[color,text-shadow] duration-700",
        flash === "up" && "text-site-accent [text-shadow:0_0_0.35em_color-mix(in_oklab,var(--site-accent)_45%,transparent)]",
        flash === "down" && "text-bad",
        stale && "opacity-50",
      )}
      title={stale ? "Site server unreachable: count as of the last update" : undefined}
    >
      {counts.counted}
    </span>
  );
}

export const BayTile = memo(function BayTile({
  id,
  desk,
  showShadow,
  focused,
  onFocus,
}: {
  id: string;
  desk: boolean;
  showShadow: boolean;
  focused: boolean;
  onFocus: (id: string) => void;
}) {
  const bay = useWall(selectBay(id)) as Bay;
  const counts = useWall(selectCounts(id));
  const stale = useServerDown();
  const raw = useDebouncedHealth(useWall(useShallow(selectTileHealth(id))));
  // Server outage: one banner says so; the tiles go quiet instead of six red "Video error"s.
  const health: TileHealth = stale && raw.level !== "idle" ? { level: "idle", label: "Offline", detail: "Waiting for the site server", since: raw.since } : raw;
  // Boxes only over a picture: never left behind on a hidden or frozen video.
  const picture = useWall((s) => {
    const v = s.video[id]?.state;
    return v === "live" || v === "buffering" || v === "behind";
  });
  const { ref, box } = useContainBox(bay.width / bay.height);
  const troubled = health.level === "bad" || health.level === "warn";

  return (
    <section
      className={cn(
        "@container flex h-full min-h-0 min-w-0 flex-col overflow-hidden rounded-xl bg-card ring-1 transition-shadow",
        health.level === "bad" ? "ring-2 ring-bad/80" : health.level === "warn" ? "ring-2 ring-warn/70" : "ring-foreground/10",
        focused && "ring-2 ring-site-accent",
      )}
      aria-label={`Bay ${bay.id}`}
    >
      {/* Trouble tints the whole header band: readable as "that one" from across the room. */}
      <header
        className={cn(
          "flex items-center justify-between gap-2 px-[2.5cqw] py-[1.1cqw] transition-colors duration-500",
          health.level === "bad" && "bg-bad/20",
          health.level === "warn" && "bg-warn/15",
        )}
      >
        {desk ? (
          <button
            type="button"
            onClick={() => onFocus(bay.id)}
            className="truncate rounded text-left text-[clamp(1rem,5cqw,2.4rem)] leading-tight font-semibold hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            title="Show this bay's events"
          >
            {bay.id}
          </button>
        ) : (
          <h2 className="truncate text-[clamp(1rem,5cqw,2.4rem)] leading-tight font-semibold">{bay.id}</h2>
        )}
        <HealthPill health={health} className="text-[clamp(0.75rem,3.2cqw,1.5rem)]" />
      </header>

      <div ref={ref} className="relative flex min-h-0 flex-1 items-center justify-center bg-black">
        {box.w > 0 && (
          <div className="relative" style={{ width: box.w, height: box.h }}>
            <BayVideo bay={bay} />
            {picture && !stale && <DetectionOverlay bay={bay} showShadow={showShadow} />}
            {health.level !== "ok" && health.level !== "warn" && (
              // Centered, well below the frame-stamp strip; only when there's no live picture.
              <div className="pointer-events-none absolute inset-x-0 top-1/3 flex flex-col items-center gap-1 text-center">
                <span className={cn("rounded-md bg-label-bg/85 px-3 py-1 text-[clamp(0.9rem,4.5cqw,2rem)] font-semibold", troubled ? "text-bad" : "text-muted-foreground")}>
                  {health.label}
                </span>
                {health.detail && <span className="rounded bg-label-bg/85 px-2 text-[clamp(0.7rem,2.8cqw,1.2rem)] text-muted-foreground">{health.detail}</span>}
              </div>
            )}
          </div>
        )}
      </div>

      <footer className="flex items-center justify-between gap-2 border-t border-border px-[2.5cqw] py-[0.8cqw]">
        <div className="flex min-w-0 flex-col text-[clamp(0.7rem,2.7cqw,1.2rem)] leading-snug text-muted-foreground">
          <span className="font-medium tracking-wider uppercase">Cups</span>
          {desk ? (
            <span className="truncate tabular-nums">
              S {counts.bySize.S} · M {counts.bySize.M} · L {counts.bySize.L} · void {counts.voided}
              {counts.pendingVerdicts > 0 && ` · ${counts.pendingVerdicts} open`}
              {counts.shadowPours > 0 && ` · shadow ${counts.shadowPours}`}
            </span>
          ) : (
            counts.lastPour && <span className="truncate tabular-nums">last {counts.lastPour.size} at {counts.lastPour.tEnd.toFixed(0)} s</span>
          )}
        </div>
        <div className="text-[clamp(2.25rem,12cqw,7rem)] leading-none">
          <CountFlash counts={counts} bayId={bay.id} stale={stale} />
        </div>
      </footer>
    </section>
  );
});
