"use client";

import { useEffect, useState } from "react";
import { useWall } from "@/lib/runtime";

/** `value` once it has held for `ms` (true) — instant back to false. Keeps blips off the wall. */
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

/** The site server is unreachable: the event stream has been away ≥ 3 s, or the clock gave up.
 *  While true, every bay's trouble is the server's, not the camera's (D-406). */
export function useServerDown(): boolean {
  const away = useWall(
    (s) =>
      s.clock.status === "unreachable" ||
      s.stream.status === "down" ||
      s.stream.status === "reconnecting",
  );
  return useHeldTrue(away, SERVER_DOWN_HOLD_MS);
}
