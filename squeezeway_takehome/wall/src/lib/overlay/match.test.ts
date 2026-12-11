import { describe, expect, it } from "vitest";
import { applyHold, estimateCadence, pickDet } from "./match";

const grid = (step: number, n: number, start = 0) =>
  Array.from({ length: n }, (_, i) => ({ t: +(start + i * step).toFixed(3) }));

describe("estimateCadence", () => {
  it("median spacing of recent dets (every 2nd frame at 30 fps)", () => {
    expect(estimateCadence(grid(1 / 15, 30), 0.1)).toBeCloseTo(0.067, 2);
  });
  it("ignores a stall gap and duplicate t", () => {
    const ts = [...grid(0.08, 10), { t: 4.0 }, { t: 4.0 }, { t: 4.08 }];
    expect(estimateCadence(ts, 1)).toBeCloseTo(0.08, 6);
  });
  it("falls back with too few dets", () => {
    expect(estimateCadence([{ t: 1 }, { t: 1.1 }], 2 / 30)).toBeCloseTo(2 / 30, 9);
  });
});

describe("pickDet", () => {
  const dets = grid(0.08, 20); // 0, 0.08, ...
  it("exact frame", () => expect(pickDet(dets, 0.4, 0.08)!.t).toBeCloseTo(0.4, 6));
  it("frame between dets: the earlier on a tie", () =>
    expect(pickDet(dets, 0.44, 0.08)!.t).toBeCloseTo(0.4, 6));
  it("det slightly after T (rounded t) wins when nearer", () =>
    expect(pickDet(dets, 0.4795, 0.08)!.t).toBeCloseTo(0.48, 6));
  it("nothing within 1.5 cadences -> null", () => {
    expect(pickDet(dets, 1.52 + 0.121, 0.08)).toBeNull();
    expect(pickDet(dets, 1.52 + 0.119, 0.08)!.t).toBeCloseTo(1.52, 6);
  });
  it("det far ahead of T is not used", () => expect(pickDet(dets, -0.05, 0.08)).toBeNull());
  it("empty / bad input", () => {
    expect(pickDet([], 1, 0.08)).toBeNull();
    expect(pickDet(dets, NaN, 0.08)).toBeNull();
  });
});

describe("applyHold", () => {
  it("holds <= 120 ms then clears", () => {
    const a = { t: 1 };
    let s = applyHold(a, { det: null, at: 0 }, 1000);
    expect(s.draw).toBe(a);
    s = applyHold(null, s.next, 1100);
    expect(s.draw).toBe(a);
    s = applyHold(null, s.next, 1130);
    expect(s.draw).toBeNull();
    s = applyHold(null, s.next, 1140);
    expect(s.draw).toBeNull();
  });
});
