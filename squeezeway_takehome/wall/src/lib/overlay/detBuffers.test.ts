import { describe, expect, it } from "vitest";
import type { Det } from "../contracts";
import { createDetRegistry, RETAIN_S } from "./detBuffers";

let seq = 0;
const det = (t: number, over: Partial<Det> = {}): Det => ({
  bay: "b",
  model: "m1",
  t,
  frameIdx: 0,
  boxes: [],
  seq: ++seq,
  arrivedAt: 0,
  ...over,
});

describe("det buffers", () => {
  it("keeps t order with out-of-order inserts", () => {
    const r = createDetRegistry();
    for (const t of [0.2, 0.0667, 0.1333, 0.0]) r.feed(det(t));
    expect(
      r
        .get("b")
        .list("m1")
        .map((d) => d.t),
    ).toEqual([0.0, 0.0667, 0.1333, 0.2]);
    expect(r.get("b").size).toBe(4);
    expect(r.get("b").newestT("m1")).toBe(0.2);
  });
  it("same seq twice is a no-op", () => {
    const r = createDetRegistry();
    const d = det(1);
    r.feed(d);
    r.feed({ ...d, boxes: [{ cls: "cup", conf: 1, track: 1, bbox: [0, 0, 1, 1] }] });
    expect(r.get("b").size).toBe(1);
    expect(r.get("b").list("m1")[0].boxes).toEqual([]);
  });
  it("same (model, t): later arrival replaces (D-002)", () => {
    const r = createDetRegistry();
    r.feed(det(47, { boxes: [{ cls: "straw", conf: 1, track: 1, bbox: [0, 0, 1, 1] }] }));
    const genuine = det(47);
    r.feed(genuine);
    expect(r.get("b").size).toBe(1);
    expect(r.get("b").match(47, 0.01, "m1")).toBe(genuine);
    // other model at same t is separate
    r.feed(det(47, { model: "shadow" }));
    expect(r.get("b").size).toBe(2);
    expect(r.get("b").models().sort()).toEqual(["m1", "shadow"]);
  });
  it("match: closest within tol, per model", () => {
    const r = createDetRegistry();
    for (const t of [1, 1.08, 1.16]) r.feed(det(t));
    expect(r.get("b").match(1.1, 0.04, "m1")!.t).toBe(1.08);
    expect(r.get("b").match(1.3, 0.04, "m1")).toBeNull();
    expect(r.get("b").match(1.1, 0.04, "other")).toBeNull();
  });
  it("pruneBefore and retention cap", () => {
    const r = createDetRegistry();
    for (let i = 0; i < 10; i++) r.feed(det(i));
    r.get("b").pruneBefore(5);
    expect(r.get("b").list("m1")[0].t).toBe(5);
    r.feed(det(9 + RETAIN_S + 1));
    expect(
      r
        .get("b")
        .list("m1")
        .every((d) => d.t >= 10),
    ).toBe(true);
    // far older than retention: ignored
    r.feed(det(0));
    expect(
      r
        .get("b")
        .list("m1")
        .some((d) => d.t === 0),
    ).toBe(false);
    expect(r.get("b").newestT("m1")).toBe(9 + RETAIN_S + 1);
  });
  it("late count: dets arriving at/after their frame was presented", () => {
    const r = createDetRegistry();
    r.feed(det(1)); // nothing presented yet
    r.notePresented("b", 2);
    r.feed(det(1.5)); // late
    r.feed(det(2)); // late (equal)
    r.feed(det(2.5)); // on time
    expect(r.lateCount("b")).toBe(2);
    expect(r.lateCount("nobody")).toBe(0);
    r.clearAll();
    expect(r.lateCount("b")).toBe(0);
    expect(r.get("b").size).toBe(0);
  });
  it("never throws on junk", () => {
    const r = createDetRegistry();
    expect(() => r.feed(null as unknown as Det)).not.toThrow();
    expect(() => r.feed(det(NaN))).not.toThrow();
    expect(r.get("b").size).toBe(0);
  });
});
