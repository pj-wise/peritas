"use client";

import { useEffect, useState } from "react";
import { useWall } from "@/lib/runtime";

/** True only once `value` has been true for `ms`; drops back to false immediately. Keeps blips off the wall. */
export function useHeldTrue(value: boolean, ms: number): boolean {
  const [held, setHeld] = useState(false);
  useEffect(() => {
    if (!value) {
      setHeld(false);
      return;
    }
    const t = setTimeout(() => setHeld(true), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return held;
}

/** Planned SSE drops reconnect in well under a second; 3 s without the event stream is an outage. */
export const SERVER_DOWN_HOLD_MS = 3000;

/** True when the site server is unreachable: the event stream has been away for 3 s or more,
 *  or the clock has given up. While it's true, every bay's trouble is the server's rather than
 *  its camera's, so the wall shows one alarm instead of a red tile per bay. */
export function useServerDown(): boolean {
  const away = useWall(
    (s) =>
      s.clock.status === "unreachable" ||
      s.stream.status === "down" ||
      s.stream.status === "reconnecting",
  );
  return useHeldTrue(away, SERVER_DOWN_HOLD_MS);
}
