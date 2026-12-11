"use client";

import { useEffect, useState } from "react";
import { CircleAlert, CircleCheck, CircleDashed, CircleX } from "lucide-react";
import { cn } from "@/lib/utils";
import type { HealthLevel, TileHealth } from "@/lib/contracts";

const HOLD_BAD_MS = 1000; // a warn or bad state has to last this long before it shows
const HOLD_OK_MS = 1500; // and a recovery this long before the pill goes green

/** Tile health, debounced so brief blips (planned SSE drops, a stall at the live edge) don't flash. */
export function useDebouncedHealth(h: TileHealth): TileHealth {
  const [shown, setShown] = useState(h);
  useEffect(() => {
    if (h.level === shown.level && h.label === shown.label) {
      if (h.detail !== shown.detail) setShown(h);
      return;
    }
    const worse = rank(h.level) > rank(shown.level);
    const wait = h.level === "ok" ? HOLD_OK_MS : worse ? HOLD_BAD_MS : 300;
    const t = setTimeout(() => setShown(h), wait);
    return () => clearTimeout(t);
  }, [h, shown]);
  return shown;
}

const rank = (l: HealthLevel) => ({ ok: 0, idle: 1, warn: 2, bad: 3 })[l];

const STYLE: Record<HealthLevel, { cls: string; Icon: typeof CircleCheck }> = {
  ok: { cls: "bg-ok/10 text-ok ring-ok/35", Icon: CircleCheck },
  warn: { cls: "bg-warn/12 text-warn ring-warn/45", Icon: CircleAlert },
  bad: { cls: "bg-bad/15 text-bad ring-bad/55", Icon: CircleX },
  idle: { cls: "bg-inset text-muted-foreground ring-border", Icon: CircleDashed },
};

export function HealthPill({ health, className }: { health: TileHealth; className?: string }) {
  const { cls, Icon } = STYLE[health.level];
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 font-bold whitespace-nowrap ring-1",
        cls,
        className,
      )}
      title={health.detail ?? undefined}
      data-health={health.level}
    >
      <Icon className="size-[1.1em] shrink-0" aria-hidden />
      {health.label}
    </span>
  );
}
