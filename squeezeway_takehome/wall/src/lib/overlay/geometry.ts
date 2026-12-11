// Pure geometry for the detection overlay. No imports, no DOM: unit-tested in vitest and
// imported directly by tools/overlay-check.mjs (node type stripping) for the visual check.
//
// A box goes through three steps: undo the letterbox to get from model-input space to
// frame pixels, clamp it to the frame and cut it off below the stamp strip, then scale
// it from frame pixels to the canvas's CSS pixels.
//
// Every size comes from the manifest (model_input) and the bay (width/height).

export type Rect = { x1: number; y1: number; x2: number; y2: number };
export type Size = { width: number; height: number };

export interface Letterbox {
  /** model px per frame px */
  s: number;
  padX: number;
  padY: number;
}

/** How the frame sits inside the model input: s = min(Mw/W, Mh/H), padding centred. */
export function letterbox(model: Size, frame: Size): Letterbox | null {
  const { width: Mw, height: Mh } = model;
  const { width: W, height: H } = frame;
  if (!(Mw > 0 && Mh > 0 && W > 0 && H > 0)) return null;
  const s = Math.min(Mw / W, Mh / H);
  return { s, padX: (Mw - W * s) / 2, padY: (Mh - H * s) / 2 };
}

/** Model-space bbox [x1,y1,x2,y2] to frame px. Unclamped; null on non-finite input. */
export function modelToFrame(bbox: readonly number[], lb: Letterbox): Rect | null {
  if (!bbox || bbox.length < 4) return null;
  const [a, b, c, d] = bbox;
  if (![a, b, c, d].every(Number.isFinite)) return null;
  const x1 = (Math.min(a, c) - lb.padX) / lb.s;
  const x2 = (Math.max(a, c) - lb.padX) / lb.s;
  const y1 = (Math.min(b, d) - lb.padY) / lb.s;
  const y2 = (Math.max(b, d) - lb.padY) / lb.s;
  return { x1, y1, x2, y2 };
}

/** Smallest box side (frame px) worth drawing after clamping. */
export const MIN_BOX_FRAME_PX = 2;

/** Clamp to [0,W]x[0,H]. Real detections often overshoot the edge by a pixel or so of
 *  rounding, so we clamp rather than drop. Returns null when nothing meaningful is left
 *  (degenerate or fully outside). */
export function clampToFrame(r: Rect, frame: Size, minPx = MIN_BOX_FRAME_PX): Rect | null {
  const x1 = Math.max(0, Math.min(frame.width, r.x1));
  const x2 = Math.max(0, Math.min(frame.width, r.x2));
  const y1 = Math.max(0, Math.min(frame.height, r.y1));
  const y2 = Math.max(0, Math.min(frame.height, r.y2));
  if (x2 - x1 < minPx || y2 - y1 < minPx) return null;
  return { x1, y1, x2, y2 };
}

/** Model bbox to a clamped frame rect, or null. */
export function mapBox(bbox: readonly number[], model: Size, frame: Size): Rect | null {
  const lb = letterbox(model, frame);
  if (!lb) return null;
  const r = modelToFrame(bbox, lb);
  return r ? clampToFrame(r, frame) : null;
}

// Frame-stamp keep-out. Nothing is drawn over the stamp strip at the top of each frame,
// since people read the stamp. We use a fixed size rather than scanning the frame for the
// strip at runtime: the scan would need a canvas readback per stream and adds ways to fail.

/** Minimum keep-out at the top of every frame, frame px. The stamp strip in train_01 is the
 *  same pixel height at every resolution; this is that floor. */
export const STRIP_MIN_FRAME_PX = 26;
/** Keep-out as a fraction of frame height, for taller frames whose stamp may scale. */
export const STRIP_FRACTION = 0.04;

/** Height of the top band nothing may be drawn in, frame px. */
export function stripKeepOutPx(frameHeight: number): number {
  if (!(frameHeight > 0)) return STRIP_MIN_FRAME_PX;
  return Math.min(frameHeight, Math.max(STRIP_MIN_FRAME_PX, STRIP_FRACTION * frameHeight));
}

/** Clip a rect to below the strip (y >= keepOut). null when nothing is left. */
export function belowStrip(r: Rect, keepOut: number, minPx = MIN_BOX_FRAME_PX): Rect | null {
  const y1 = Math.max(r.y1, keepOut);
  if (r.y2 - y1 < minPx) return null;
  return { x1: r.x1, y1, x2: r.x2, y2: r.y2 };
}

// Frame to canvas

export interface Fit {
  /** CSS px per frame px */
  k: number;
  offX: number;
  offY: number;
}

/** object-fit: contain of the frame inside a box (the canvas). The tile renders the video at its
 *  exact aspect, so normally offX = offY = 0; this keeps us right if it ever doesn't. */
export function containFit(frame: Size, box: Size): Fit | null {
  if (!(frame.width > 0 && frame.height > 0 && box.width > 0 && box.height > 0)) return null;
  const k = Math.min(box.width / frame.width, box.height / frame.height);
  return { k, offX: (box.width - frame.width * k) / 2, offY: (box.height - frame.height * k) / 2 };
}

export function frameToCanvas(r: Rect, fit: Fit): Rect {
  return {
    x1: fit.offX + r.x1 * fit.k,
    y1: fit.offY + r.y1 * fit.k,
    x2: fit.offX + r.x2 * fit.k,
    y2: fit.offY + r.y2 * fit.k,
  };
}

// Labels

/** Label font size from the displayed frame: readable from 3 m on a 1920x1080 wall tile, not
 *  huge on 1366x768. `shortSide` = min(displayed width, height) in CSS px. */
export function labelFontPx(shortSide: number): number {
  return Math.round(Math.max(12, Math.min(26, shortSide * 0.055)));
}

/** Where a label of height h goes for a canvas-space box: above the top edge unless that would
 *  enter the keep-out (minY), then inside the box against its bottom edge. Returns the label's top y. */
export function labelTop(box: Rect, h: number, minY: number): number {
  const above = box.y1 - h;
  if (above >= minY) return above;
  return Math.max(minY, box.y2 - h);
}
