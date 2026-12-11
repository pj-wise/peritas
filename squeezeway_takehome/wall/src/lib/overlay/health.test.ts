import { describe, expect, it } from "vitest";
import { detectorState, segmentStartAt } from "./health";

const segs = [
  { file_t: 0, site_t: 0, duration: 20 },
  { file_t: 20, site_t: 28, duration: 62 },
];

describe("detector health", () => {
  it("segmentStartAt", () => {
    expect(segmentStartAt(segs, 5)).toBe(0);
    expect(segmentStartAt(segs, 24)).toBeNull();
    expect(segmentStartAt(segs, 30)).toBe(28);
  });
  it("unknown without footage", () => {
    expect(detectorState({ video: "gap", presentedT: 24, newestT: 20, segments: segs })).toBe(
      "unknown",
    );
    expect(detectorState({ video: undefined, presentedT: 5, newestT: 5, segments: segs })).toBe(
      "unknown",
    );
    expect(detectorState({ video: "live", presentedT: null, newestT: 5, segments: segs })).toBe(
      "unknown",
    );
  });
  it("ok / late / silent by lag", () => {
    const at = (newestT: number | null, presentedT: number) =>
      detectorState({ video: "live", presentedT, newestT, segments: segs });
    expect(at(10, 10.3)).toBe("ok");
    expect(at(10.5, 10.3)).toBe("ok"); // dets ahead of the video
    expect(at(10, 11.5)).toBe("late"); // a stall
    expect(at(10, 16)).toBe("silent");
    expect(at(null, 3)).toBe("late");
    expect(at(null, 0.5)).toBe("ok");
  });
  it("counts from the segment start after a footage gap", () => {
    expect(detectorState({ video: "live", presentedT: 28.3, newestT: 20, segments: segs })).toBe(
      "ok",
    );
    expect(detectorState({ video: "live", presentedT: 34, newestT: 20, segments: segs })).toBe(
      "silent",
    );
  });
});
