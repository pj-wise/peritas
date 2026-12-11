import { describe, expect, it } from "vitest";
import { parseRecord, validateStreamSpec } from "./parse";
import { fixture } from "./testUtils";

const MI = { width: 320, height: 320 };

describe("parse: every malformed line from RECON", () => {
  const lines = fixture("malformed.jsonl");
  it("has all five recorded lines", () => expect(lines.length).toBe(5));
  // An unrecognised class alone isn't malformed: the record parses, and the genuine det
  // for the same (model, t) that follows replaces it in the overlay buffer.
  const onlyUnknownClass = (data: string) =>
    /"cls":\s*"(?!cup"|hand")/.test(data) && !/null|"n\/a"|-\d/.test(data);
  for (const l of lines) {
    it(`seq ${l.seq}: never throws; dropped unless only its class is unfamiliar`, () => {
      const r = parseRecord(l.data, l.seq, MI);
      if (onlyUnknownClass(l.data)) expect(r.ok).toBe(true);
      else {
        expect(r.ok).toBe(false);
        if (!r.ok) expect(r.kind).toBe("malformed");
      }
    });
  }
  it("attributes parseable junk to its bay", () => {
    const rs = lines
      .filter((l) => !onlyUnknownClass(l.data))
      .map((l) => parseRecord(l.data, l.seq, MI));
    expect(rs.map((r) => (!r.ok ? r.bay : "ok")).filter((b) => b !== null).length).toBe(3); // the truncated one has no readable bay
  });
});

describe("parse: valid edge cases", () => {
  const [emptyShadow, overshoot, shadow] = fixture("valid-edge.jsonl");

  it("accepts the shadow schema and normalises it", () => {
    const r = parseRecord(shadow.data, shadow.seq, MI);
    expect(r.ok).toBe(true);
    if (r.ok && r.record.type === "det") {
      expect(r.record.det.model).not.toBe("v1");
      expect(r.record.det.boxes[0]).toEqual({
        cls: "cup",
        conf: 0.631,
        track: 1,
        bbox: [139.6, 100.1, 183.6, 161.3],
      });
    }
    expect(parseRecord(emptyShadow.data, emptyShadow.seq, MI).ok).toBe(true);
  });

  it("clamps boxes a little past the model edge instead of dropping them", () => {
    const r = parseRecord(overshoot.data, overshoot.seq, MI);
    expect(r.ok).toBe(true);
    if (r.ok && r.record.type === "det") {
      expect(r.record.clampedBoxes).toBe(1);
      expect(Math.max(...r.record.det.boxes.map((b) => b.bbox[2]))).toBeLessThanOrEqual(320);
    }
  });
});

describe("parse: synthetic junk", () => {
  const cases: Array<[string, unknown]> = [
    ["array", []],
    ["null", null],
    ["number", 7],
    ["no type", { stream: "a" }],
    ["det NaN-ish t", { type: "det", stream: "a", model: "m", frame_idx: 0, t: "1", boxes: [] }],
    ["det negative t", { type: "det", stream: "a", model: "m", frame_idx: 0, t: -1, boxes: [] }],
    ["det empty stream", { type: "det", stream: "", model: "m", frame_idx: 0, t: 1, boxes: [] }],
    [
      "det inverted bbox",
      {
        type: "det",
        stream: "a",
        model: "m",
        frame_idx: 0,
        t: 1,
        boxes: [{ cls: "cup", conf: 0.5, track: 1, bbox: [10, 10, 5, 20] }],
      },
    ],
    [
      "det 3-number bbox",
      {
        type: "det",
        stream: "a",
        model: "m",
        frame_idx: 0,
        t: 1,
        boxes: [{ cls: "cup", conf: 0.5, track: 1, bbox: [1, 2, 3] }],
      },
    ],
    ["det no boxes", { type: "det", stream: "a", model: "m", frame_idx: 0, t: 1 }],
    [
      "pour t_end < t_start",
      { type: "pour", id: "x", stream: "a", model: "m", t_start: 5, t_end: 4, size: "M" },
    ],
    // Deliberate: a pour from before the session started means a broken device clock, so it's
    // malformed and not counted (tools/groundtruth.mjs does count it).
    [
      "pour negative times",
      { type: "pour", id: "x", stream: "a", model: "m", t_start: -5, t_end: -2, size: "M" },
    ],
    [
      "pour bad size",
      { type: "pour", id: "x", stream: "a", model: "m", t_start: 1, t_end: 4, size: "XL" },
    ],
    [
      "pour empty id",
      { type: "pour", id: "", stream: "a", model: "m", t_start: 1, t_end: 4, size: "M" },
    ],
    ["verdict bad status", { type: "verdict", pour: "x", status: "maybe", decided_at: 3 }],
    ["verdict relabel no size", { type: "verdict", pour: "x", status: "relabel", decided_at: 3 }],
    ["verdict Infinity", { type: "verdict", pour: "x", status: "ok", decided_at: Infinity }],
    [
      "stream_added bad spec",
      {
        type: "stream_added",
        stream: "a",
        manifest: { id: "a", url: "/x", width: 0, height: 1, fps: 1, segments: [] },
      },
    ],
    [
      "stream_added id mismatch",
      {
        type: "stream_added",
        stream: "a",
        manifest: { id: "b", url: "/x", width: 1, height: 1, fps: 1, segments: [] },
      },
    ],
    ["stream_removed no stream", { type: "stream_removed" }],
  ];
  for (const [name, v] of cases) {
    it(`rejects ${name}`, () => {
      const r = parseRecord(JSON.stringify(v), 1, MI);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.kind).toBe("malformed");
    });
  }
  it("counts unknown types separately", () => {
    const r = parseRecord(JSON.stringify({ type: "heartbeat" }), 1, MI);
    expect(r).toEqual({ ok: false, kind: "unknown", type: "heartbeat", bay: null });
  });
  it("never throws on garbage strings", () => {
    for (const s of ["", "{", "nul", "\u0000", "[1,2", '{"type":"det","boxes":{"length":1e9}}'])
      expect(() => parseRecord(s, 1, MI)).not.toThrow();
  });
  it("validates stream specs", () => {
    const ok = validateStreamSpec({
      id: "k-a",
      url: "/s/k-a.webm",
      width: 1280,
      height: 720,
      fps: 25,
      segments: [{ file_t: 0, site_t: 4, duration: 10 }],
    });
    expect(typeof ok).toBe("object");
    expect(
      typeof validateStreamSpec({
        id: "k-a",
        url: "/s",
        width: 1,
        height: 1,
        fps: 1,
        segments: [{ file_t: 0, site_t: 0, duration: -1 }],
      }),
    ).toBe("string");
  });
});

describe("parse: implausible times", () => {
  it("rejects a det timed absurdly far in the future", () => {
    const r = parseRecord(
      '{"type":"det","stream":"b","model":"v1","frame_idx":1,"t":1e300,"boxes":[]}',
      1,
      { width: 320, height: 320 },
    );
    expect(r.ok).toBe(false);
  });
  it("rejects a verdict decided absurdly far in the future", () => {
    const r = parseRecord('{"type":"verdict","pour":"p","status":"void","decided_at":1e12}', 2, {
      width: 320,
      height: 320,
    });
    expect(r.ok).toBe(false);
  });
});
