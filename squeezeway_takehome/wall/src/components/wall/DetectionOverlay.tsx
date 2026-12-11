"use client";

// Detector boxes for the exact frame on screen. It's a plain canvas redrawn once per presented
// frame (the frame bus is fed by requestVideoFrameCallback), so React doesn't re-render per frame.
// Nothing is drawn over the frame-stamp strip at the top of the picture: boxes that reach into it
// are cut off at its lower edge. Only the primary model's boxes are drawn, unless showShadow is
// set, because shadow models aren't counted and doubled boxes would look like a fault.

import { useEffect, useRef } from "react";
import type { Bay, Det, DetBuffer, PresentedFrame } from "@/lib/contracts";
import { useRuntime } from "@/lib/runtime";
import {
  belowStrip,
  containFit,
  frameToCanvas,
  labelFontPx,
  labelTop,
  mapBox,
  stripKeepOutPx,
  type Size,
} from "@/lib/overlay/geometry";
import { applyHold, estimateCadence, pickDet, type Hold } from "@/lib/overlay/match";
import { detectorState, HEALTH_INTERVAL_MS } from "@/lib/overlay/health";

/** Dets this far behind the presented frame are no longer needed for drawing. */
const PRUNE_BEHIND_S = 10;
const STROKE_CSS_PX = 2;

interface Palette {
  cup: string;
  hand: string;
  other: string;
  shadow: string;
  labelBg: string;
  font: string;
}

function readPalette(el: Element): Palette {
  const cs = getComputedStyle(el);
  const v = (name: string, fb: string) => cs.getPropertyValue(name).trim() || fb;
  return {
    cup: v("--det-cup", "lime"),
    hand: v("--det-hand", "cyan"),
    other: v("--muted-foreground", "gray"),
    shadow: v("--det-shadow", "violet"),
    labelBg: v("--label-bg", "black"),
    font: v("--font-sans", "sans-serif"),
  };
}

function colourFor(cls: string, p: Palette): string {
  if (cls === "cup") return p.cup;
  if (cls === "hand") return p.hand;
  return p.other; // an unfamiliar class is still drawn, just in a quiet neutral colour
}

/** The det to draw for one model at site time T, given that model's observed det cadence. */
function matchFor(buf: DetBuffer, model: string, T: number, fallbackCadence: number): Det | null {
  const list = buf.list(model);
  return pickDet(list, T, estimateCadence(list, fallbackCadence));
}

export function DetectionOverlay({ bay, showShadow = false }: { bay: Bay; showShadow?: boolean }) {
  const rt = useRuntime();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  // Latest props for callbacks that outlive a render.
  const bayRef = useRef(bay);
  const shadowRef = useRef(showShadow);
  useEffect(() => {
    bayRef.current = bay;
    shadowRef.current = showShadow;
  }, [bay, showShadow]);

  const bayId = bay.id;

  // Drawing: subscribe to the frame bus, draw once per presented frame.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || rt.fixture) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const palette = readPalette(canvas);
    let css: Size = { width: 0, height: 0 };
    let dpr = 1;
    const holds = new Map<string, Hold<Det>>();
    let lastFrame: PresentedFrame | null = null;

    const resize = () => {
      const r = canvas.getBoundingClientRect();
      dpr = window.devicePixelRatio || 1;
      css = { width: r.width, height: r.height };
      const w = Math.max(1, Math.round(r.width * dpr));
      const h = Math.max(1, Math.round(r.height * dpr));
      if (canvas.width !== w) canvas.width = w;
      if (canvas.height !== h) canvas.height = h;
    };

    const draw = (frame: PresentedFrame | null) => {
      try {
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        if (!frame) return;
        const b = bayRef.current;
        const st = rt.store.getState();
        const modelInput = st.modelInput;
        const frameSize: Size = { width: b.width, height: b.height };
        const fit = containFit(frameSize, css);
        if (!modelInput || !fit) return;

        const buf = rt.dets.get(b.id);
        const primary = st.primaryModel;
        const fallbackCadence = b.fps > 0 ? 2 / b.fps : 0.1;
        const models = [primary];
        if (shadowRef.current) for (const m of buf.models()) if (m !== primary) models.push(m);

        const keepOut = stripKeepOutPx(b.height);
        const clipTop = fit.offY + keepOut * fit.k;
        const clipBottom = fit.offY + b.height * fit.k;
        if (clipBottom - clipTop <= 0) return;

        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.save();
        ctx.beginPath();
        ctx.rect(fit.offX, clipTop, b.width * fit.k, clipBottom - clipTop);
        ctx.clip();

        const fontPx = labelFontPx(Math.min(b.width * fit.k, b.height * fit.k));
        ctx.font = `600 ${fontPx}px ${palette.font}`;
        ctx.textBaseline = "top";
        ctx.lineWidth = STROKE_CSS_PX;
        const padX = Math.round(fontPx * 0.3);
        const labelH = Math.round(fontPx * 1.3);

        for (const model of models) {
          const prev = holds.get(model) ?? { det: null, at: frame.presentedAt };
          const m0 = matchFor(buf, model, frame.siteT, fallbackCadence);
          // The detector sometimes emits one empty det in the middle of a run of boxed ones.
          // Treat that as a miss so the short hold (120 ms at most) covers it, instead of the
          // box blinking off for a frame on a cup that never moved.
          const m =
            m0 && m0.boxes.length === 0 && prev.det && prev.det.boxes.length > 0 ? null : m0;
          const { draw: det, next } = applyHold(m, prev, frame.presentedAt);
          holds.set(model, next);
          if (!det) continue;
          const isShadow = model !== primary;
          for (const box of det.boxes) {
            const fr = mapBox(box.bbox, modelInput, frameSize);
            const clipped = fr && belowStrip(fr, keepOut);
            if (!clipped) continue;
            const c = frameToCanvas(clipped, fit);
            const colour = isShadow ? palette.shadow : colourFor(box.cls, palette);
            ctx.strokeStyle = colour;
            ctx.strokeRect(c.x1, c.y1, c.x2 - c.x1, c.y2 - c.y1);

            const conf = Number.isFinite(box.conf) ? Math.round(box.conf * 100) : null;
            const text = `${isShadow ? `${model} ` : ""}${box.cls}${conf != null ? ` ${conf}%` : ""}`;
            const tw = ctx.measureText(text).width + padX * 2;
            const ly = labelTop(c, labelH, clipTop);
            const lx = Math.max(
              fit.offX,
              Math.min(c.x1 - STROKE_CSS_PX / 2, fit.offX + b.width * fit.k - tw),
            );
            ctx.fillStyle = palette.labelBg;
            ctx.fillRect(lx, ly, tw, labelH);
            ctx.fillStyle = colour;
            ctx.fillText(text, lx + padX, ly + (labelH - fontPx) / 2);
          }
        }
        ctx.restore();
      } catch {
        // A bad det must never break the tile.
      }
    };

    const onFrame = (frame: PresentedFrame) => {
      lastFrame = frame;
      rt.dets.notePresented(frame.bay, frame.siteT);
      draw(frame);
    };

    resize();
    const ro = new ResizeObserver(() => {
      resize();
      draw(lastFrame);
    });
    ro.observe(canvas);
    const unsub = rt.frames.subscribe(bayId, onFrame);
    const initial = rt.frames.latest(bayId);
    if (initial) onFrame(initial);

    return () => {
      unsub();
      ro.disconnect();
    };
  }, [rt, bayId]);

  // Detector health and pruning run on a slow interval, so they keep going when frames stop arriving.
  useEffect(() => {
    if (rt.fixture) return;
    const tick = () => {
      try {
        const b = bayRef.current;
        const st = rt.store.getState();
        const frame = rt.frames.latest(b.id);
        const buf = rt.dets.get(b.id);
        if (frame) buf.pruneBefore(frame.siteT - PRUNE_BEHIND_S);
        let newestT = buf.newestT(st.primaryModel);
        // A det timed well ahead of the frame on screen can't be real, and one corrupt timestamp
        // would otherwise make a stalled detector look healthy. Ingest already drops most of
        // these, but judge the detector on the newest det that isn't from the future anyway.
        if (frame && newestT != null && newestT > frame.siteT + 5) {
          const list = buf.list(st.primaryModel);
          newestT = null;
          for (let i = list.length - 1; i >= 0; i--)
            if (list[i].t <= frame.siteT + 1) {
              newestT = list[i].t;
              break;
            }
        }
        const state = detectorState({
          video: st.video[b.id]?.state,
          presentedT: frame?.siteT ?? null,
          newestT,
          segments: b.segments,
        });
        const cur = st.detector[b.id];
        if (!cur || cur.state !== state) {
          st.actions.setDetectorHealth(b.id, {
            state,
            since: performance.now(),
            lastDetT: newestT,
          });
        }
      } catch {
        // Health is advisory; never let it throw.
      }
    };
    tick();
    const id = window.setInterval(tick, HEALTH_INTERVAL_MS);
    return () => window.clearInterval(id);
  }, [rt, bayId]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden
      className="pointer-events-none absolute inset-0 size-full"
    />
  );
}
