import { describe, expect, it } from "vitest";
import { fileToSite, footageAt, liveFileEdge, nextSegmentStart, siteToFile } from "./segments";

const one = [{ file_t: 0, site_t: 3.2, duration: 86.8 }];
// deliberately unsorted, two segments, contiguous file
const two = [
  { file_t: 20, site_t: 28, duration: 62 },
  { file_t: 0, site_t: 0, duration: 20 },
];

describe("siteToFile", () => {
  it("offsets a single shifted segment", () => {
    expect(siteToFile(one, 3.2)).toBeCloseTo(0);
    expect(siteToFile(one, 10)).toBeCloseTo(6.8);
    expect(siteToFile(one, 3.1)).toBeNull();
    expect(siteToFile(one, 90)).toBeNull();
  });
  it("handles unsorted multiple segments and gaps", () => {
    expect(siteToFile(two, 5)).toBeCloseTo(5);
    expect(siteToFile(two, 20)).toBeNull();
    expect(siteToFile(two, 27.99)).toBeNull();
    expect(siteToFile(two, 28)).toBeCloseTo(20);
    expect(siteToFile(two, 33)).toBeCloseTo(25);
  });
  it("never throws on junk", () => {
    expect(siteToFile(null, 1)).toBeNull();
    expect(siteToFile([{ file_t: NaN, site_t: 0, duration: 5 }], 1)).toBeNull();
    expect(siteToFile(two, NaN)).toBeNull();
  });
});

describe("fileToSite", () => {
  it("inverts siteToFile", () => {
    for (const T of [0, 7.5, 19.9, 28, 40, 89.9])
      expect(fileToSite(two, siteToFile(two, T)!)).toBeCloseTo(T);
    expect(fileToSite(one, 0)).toBeCloseTo(3.2);
  });
  it("maps the file frame at 25 to site 33 (second segment)", () => {
    expect(fileToSite(two, 25)).toBeCloseTo(33);
  });
  it("returns null outside the file", () => {
    expect(fileToSite(one, 200)).toBeNull();
  });
});

describe("nextSegmentStart / footageAt / liveFileEdge", () => {
  it("finds the next start", () => {
    expect(nextSegmentStart(two, 21)).toBe(28);
    expect(nextSegmentStart(two, 30)).toBeNull();
    expect(nextSegmentStart(one, 0)).toBe(3.2);
  });
  it("classifies", () => {
    expect(footageAt(one, 1)).toEqual({ kind: "not_started", resumesAt: 3.2 });
    expect(footageAt(two, 22)).toEqual({ kind: "gap", resumesAt: 28 });
    expect(footageAt(two, 95)).toEqual({ kind: "ended" });
    expect(footageAt(two, 1).kind).toBe("footage");
    expect(footageAt([], 1).kind).toBe("none");
  });
  it("computes the live edge in file time", () => {
    expect(liveFileEdge(one, 1)).toBe(-1);
    expect(liveFileEdge(one, 5)).toBeCloseTo(1.8);
    expect(liveFileEdge(two, 24)).toBe(20);
    expect(liveFileEdge(two, 30)).toBeCloseTo(22);
  });
});
