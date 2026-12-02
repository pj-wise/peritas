"use client";

// One bay's camera. The parent sizes the tile to the bay's aspect ratio; the video fills
// it (object-contain: the whole frame, never cropped). All sync logic lives in
// lib/video/bayController; this component only owns the <video> element's lifetime.

import { useEffect, useRef } from "react";
import type { Bay } from "@/lib/contracts";
import { useRuntime } from "@/lib/runtime";
import { createBayController, type BayController } from "@/lib/video/bayController";

export function BayVideo({ bay }: { bay: Bay }) {
  const rt = useRuntime();
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const ctlRef = useRef<BayController | null>(null);
  const bayRef = useRef(bay);
  bayRef.current = bay;

  useEffect(() => {
    if (rt.fixture) return;
    const video = videoRef.current;
    if (!video) return;
    let ctl: BayController | null = null;
    try {
      ctl = createBayController({
        video,
        bay: bayRef.current,
        clock: rt.clock,
        frames: rt.frames,
        store: rt.store,
        resolveUrl: rt.resolveUrl,
      });
    } catch (e) {
      console.warn("[BayVideo] controller failed to start", e);
    }
    ctlRef.current = ctl;
    return () => {
      ctlRef.current = null;
      try {
        ctl?.dispose();
      } catch {}
    };
    // One controller per bay id and runtime; bay changes go through update().
     
  }, [rt, bay.id]);

  useEffect(() => {
    try {
      ctlRef.current?.update(bay);
    } catch (e) {
      console.warn("[BayVideo] update failed", e);
    }
  }, [bay]);

  if (rt.fixture) {
    return (
      <div
        className="absolute inset-0 size-full bg-muted"
        style={{ aspectRatio: `${bay.width} / ${bay.height}` }}
        data-video-placeholder={bay.id}
        aria-label={`${bay.id} camera (fixture)`}
      />
    );
  }

  return (
    <video
      ref={videoRef}
      className="absolute inset-0 size-full object-contain"
      muted
      playsInline
      preload="auto"
      data-bay-video={bay.id}
      aria-label={`${bay.id} camera`}
    />
  );
}
