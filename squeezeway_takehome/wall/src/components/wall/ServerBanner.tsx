"use client";

import { useEffect, useRef, useState } from "react";
import { CircleX } from "lucide-react";
import { useRuntime } from "@/lib/runtime";
import { useServerDown } from "./useHeld";

const fmt = (t: number) =>
  Number.isFinite(t)
    ? `${String(Math.floor(t / 60)).padStart(2, "0")}:${(t % 60).toFixed(0).padStart(2, "0")}`
    : "--:--";

/** Full-width alarm while the site server is unreachable. The counts on screen are frozen and
 *  the operator needs to see that from across the room. Planned SSE drops reconnect well inside
 *  the hold in useServerDown, so they never trigger it. */
export function ServerBanner() {
  const { clock } = useRuntime();
  const down = useServerDown();
  const lastGood = useRef(NaN);
  const [asOf, setAsOf] = useState(NaN);
  useEffect(() => {
    if (down) {
      setAsOf(lastGood.current);
      return;
    }
    const id = setInterval(() => (lastGood.current = clock.displayT()), 500);
    return () => clearInterval(id);
  }, [down, clock]);
  if (!down) return null;
  return (
    <div
      role="alert"
      className="flex items-center gap-3 rounded-2xl border border-bad/60 bg-bad/15 px-4 py-2.5 text-bad"
    >
      <CircleX className="size-6 shrink-0" aria-hidden />
      <span className="text-lg font-extrabold">Site server unreachable · reconnecting</span>
      <span className="text-foreground/80">
        Counts are frozen as of {fmt(asOf)} site time and will catch up on their own.
      </span>
    </div>
  );
}
