import { describe, expect, it } from "vitest";
import {
  belowStrip,
  clampToFrame,
  containFit,
  frameToCanvas,
  labelTop,
  letterbox,
  mapBox,
  modelToFrame,
  stripKeepOutPx,
} from "./geometry";

const M320 = { width: 320, height: 320 };

describe("letterbox", () => {
  it("640x360 into 320x320: s 0.5, padY 70", () => {
    expect(letterbox(M320, { width: 640, height: 360 })).toEqual({ s: 0.5, padX: 0, padY: 70 });
  });
  it("portrait 360x640 into 320x320: s 0.5, padX 70", () => {
    expect(letterbox(M320, { width: 360, height: 640 })).toEqual({ s: 0.5, padX: 70, padY: 0 });
  });
  it("1280x720 into 416x416: s 0.325, padY 91", () => {
    const lb = letterbox({ width: 416, height: 416 }, { width: 1280, height: 720 })!;
    expect(lb.s).toBeCloseTo(0.325, 9);
    expect(lb.padX).toBeCloseTo(0, 9);
    expect(lb.padY).toBeCloseTo(91, 9);
  });
  it("rejects zero/NaN sizes", () => {
    expect(letterbox(M320, { width: 0, height: 360 })).toBeNull();
    expect(letterbox({ width: NaN, height: 1 }, { width: 1, height: 1 })).toBeNull();
  });
});

describe("mapBox", () => {
  it("brief example: bay1 frame 338 cup lands at x 273-363, y 198-323", () => {
    const r = mapBox([136.7, 168.9, 181.4, 231.6], M320, { width: 640, height: 360 })!;
    expect(r.x1).toBeCloseTo(273.4, 6);
    expect(r.x2).toBeCloseTo(362.8, 6);
    expect(r.y1).toBeCloseTo(197.8, 6);
    expect(r.y2).toBeCloseTo(323.2, 6);
  });
  it("portrait: x pad removed", () => {
    const r = mapBox([70, 0, 250, 320], M320, { width: 360, height: 640 })!;
    expect(r).toEqual({ x1: 0, y1: 0, x2: 360, y2: 640 });
    const c = mapBox([120, 200, 160, 260], M320, { width: 360, height: 640 })!;
    expect(c).toEqual({ x1: 100, y1: 400, x2: 180, y2: 520 });
  });
  it("1280x720 in 416", () => {
    const r = mapBox(
      [100, 150, 200, 250],
      { width: 416, height: 416 },
      { width: 1280, height: 720 },
    )!;
    expect(r.x1).toBeCloseTo(100 / 0.325, 6);
    expect(r.y1).toBeCloseTo((150 - 91) / 0.325, 6);
    expect(r.y2).toBeCloseTo((250 - 91) / 0.325, 6);
  });
  it("clamps small overshoot (x2 321.5, y1 68.6) instead of dropping", () => {
    const r = mapBox([300, 68.6, 321.5, 100], M320, { width: 640, height: 360 })!;
    expect(r.x2).toBe(640);
    expect(r.y1).toBe(0);
  });
  it("drops degenerate, out-of-frame and non-finite boxes", () => {
    const F = { width: 640, height: 360 };
    expect(mapBox([10, 100, 10, 150], M320, F)).toBeNull();
    expect(mapBox([0, 0, 320, 60], M320, F)).toBeNull(); // entirely in the top padding
    expect(mapBox([NaN, 0, 1, 1], M320, F)).toBeNull();
    expect(mapBox([1, 2, 3], M320, F)).toBeNull();
  });
  it("normalises swapped corners", () => {
    const lb = letterbox(M320, { width: 640, height: 360 })!;
    expect(modelToFrame([20, 120, 10, 100], lb)).toEqual({ x1: 20, y1: 60, x2: 40, y2: 100 });
  });
});

describe("strip keep-out", () => {
  it("is max(floor px, fraction of height)", () => {
    expect(stripKeepOutPx(360)).toBe(26);
    expect(stripKeepOutPx(640)).toBeCloseTo(26, 0); // 0.04*640 = 25.6, so the floor wins
    expect(stripKeepOutPx(1080)).toBeCloseTo(43.2, 6);
    expect(stripKeepOutPx(NaN)).toBe(26);
  });
  it("clips boxes that reach into the strip, drops boxes inside it", () => {
    expect(belowStrip({ x1: 0, y1: 10, x2: 50, y2: 80 }, 26)).toEqual({
      x1: 0,
      y1: 26,
      x2: 50,
      y2: 80,
    });
    expect(belowStrip({ x1: 0, y1: 0, x2: 50, y2: 20 }, 26)).toBeNull();
  });
  it("clampToFrame drops boxes thinner than the minimum", () => {
    expect(clampToFrame({ x1: 5, y1: 5, x2: 6, y2: 50 }, { width: 100, height: 100 })).toBeNull();
  });
});

describe("frame to canvas", () => {
  it("exact aspect: pure scale", () => {
    const fit = containFit({ width: 640, height: 360 }, { width: 1280, height: 720 })!;
    expect(fit).toEqual({ k: 2, offX: 0, offY: 0 });
    expect(frameToCanvas({ x1: 10, y1: 20, x2: 30, y2: 40 }, fit)).toEqual({
      x1: 20,
      y1: 40,
      x2: 60,
      y2: 80,
    });
  });
  it("portrait in a landscape box: centred", () => {
    const fit = containFit({ width: 360, height: 640 }, { width: 640, height: 320 })!;
    expect(fit.k).toBe(0.5);
    expect(fit.offX).toBe(230);
    expect(fit.offY).toBe(0);
  });
});

describe("labelTop", () => {
  it("above the box when clear of the strip, inside the bottom edge otherwise", () => {
    expect(labelTop({ x1: 0, y1: 100, x2: 10, y2: 200 }, 20, 26)).toBe(80);
    expect(labelTop({ x1: 0, y1: 30, x2: 10, y2: 200 }, 20, 26)).toBe(180);
    expect(labelTop({ x1: 0, y1: 26, x2: 10, y2: 30 }, 20, 26)).toBe(26);
  });
});
