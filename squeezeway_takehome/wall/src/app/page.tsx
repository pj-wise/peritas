"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { BayGrid } from "@/components/wall/BayGrid";
import { EventFeed } from "@/components/wall/EventFeed";
import { RemovedBays } from "@/components/wall/RemovedBays";
import { ServerBanner } from "@/components/wall/ServerBanner";
import { SettleTable } from "@/components/wall/SettleTable";
import { SiteStatus } from "@/components/wall/SiteStatus";
import type { WallRuntime } from "@/lib/contracts";
import { createLiveRuntime } from "@/lib/boot";
import { createFixtureRuntime, SCENARIOS, type ScenarioName } from "@/lib/fixtures";
import { WallRuntimeProvider, useWall } from "@/lib/runtime";
import { selectActiveBayIds } from "@/lib/selectors";
import { cn } from "@/lib/utils";

// The wall page. Client-only, since live video and the event stream don't exist on a
// server render. ?fixture=<scenario> shows a static scenario instead of the live site.

/** Below this width the page defaults to the desk layout (laptop up close). */
const DESK_MAX_WIDTH = 1600;

function Wall() {
  const ids = useWall(useShallow(selectActiveBayIds));
  const [desk, setDesk] = useState<boolean | null>(null);
  useEffect(() => {
    let manual: boolean | null = null;
    try {
      const v = localStorage.getItem("wall.desk");
      if (v === "1" || v === "0") manual = v === "1";
    } catch {}
    setDesk(manual ?? window.innerWidth < DESK_MAX_WIDTH);
  }, []);
  const toggle = () =>
    setDesk((d) => {
      try {
        localStorage.setItem("wall.desk", d ? "0" : "1");
      } catch {}
      return !d;
    });
  const isDesk = desk ?? false;
  // Desk: click a bay (tile name or settle row) to see only its events; click again to clear.
  const [focus, setFocus] = useState<string | null>(null);
  const onFocus = useCallback((id: string) => setFocus((f) => (f === id ? null : id)), []);
  // Desk: optionally draw the shadow model's boxes to compare with the primary. Shadow pours are never counted.
  const [showShadow, setShowShadow] = useState(false);
  // Wall: full screen on the wall content, for the wall display.
  const mainRef = useRef<HTMLElement>(null);
  const [fullscreen, setFullscreen] = useState(false);
  useEffect(() => {
    const on = () => setFullscreen(document.fullscreenElement != null);
    document.addEventListener("fullscreenchange", on);
    return () => document.removeEventListener("fullscreenchange", on);
  }, []);
  const toggleFullscreen = () => {
    try {
      if (document.fullscreenElement) void document.exitFullscreen();
      else void mainRef.current?.requestFullscreen();
    } catch {}
  };
  return (
    <main
      ref={mainRef}
      className={cn(
        "flex min-h-0 flex-1 flex-col bg-background",
        isDesk ? "gap-3 p-3" : "gap-3 px-4 py-3",
      )}
    >
      <SiteStatus
        desk={isDesk}
        onToggle={toggle}
        showShadow={isDesk && showShadow}
        onShadow={setShowShadow}
        fullscreen={fullscreen}
        onFullscreen={toggleFullscreen}
      />
      <ServerBanner />
      <div
        className={cn(
          "grid min-h-0 flex-1 gap-3",
          isDesk ? "grid-cols-[minmax(0,1fr)_22rem]" : "grid-cols-[minmax(0,1fr)_21rem]",
        )}
      >
        <div className="flex min-h-0 flex-col gap-2">
          {ids.length === 0 ? (
            <div className="flex flex-1 items-center justify-center text-xl text-muted-foreground">
              Waiting for the site server…
            </div>
          ) : (
            <BayGrid
              ids={ids}
              desk={isDesk}
              showShadow={isDesk && showShadow}
              focus={isDesk ? focus : null}
              onFocus={onFocus}
            />
          )}
          <RemovedBays />
        </div>
        <div className="flex min-h-0 flex-col gap-3">
          {isDesk && <SettleTable focus={focus} onFocus={onFocus} />}
          <EventFeed desk={isDesk} bay={focus} onClear={() => setFocus(null)} />
        </div>
      </div>
    </main>
  );
}

export default function WallPage() {
  const [rt, setRt] = useState<WallRuntime | null>(null);
  useEffect(() => {
    const name = new URLSearchParams(window.location.search).get("fixture");
    if (name && (SCENARIOS as string[]).includes(name)) {
      setRt(createFixtureRuntime(name as ScenarioName));
      return;
    }
    const live = createLiveRuntime();
    live.start();
    // Read-only handle for QA scripts (Playwright reads the clock to check sync).
    (window as unknown as { __wall?: WallRuntime }).__wall = live;
    setRt(live);
    return () => {
      live.stop();
    };
  }, []);
  if (!rt) return <main className="flex-1" />;
  return (
    <WallRuntimeProvider value={rt}>
      <Wall />
    </WallRuntimeProvider>
  );
}
