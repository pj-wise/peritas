// Record validation (D-002, D-004). Pure; never throws.
//
// A record that fails any check is dropped whole and reported as malformed.
// Boxes that overshoot the model-input edge by a little (detector rounding) are
// clamped, not dropped. Unknown record types are reported separately. The shadow
// det schema (objects[]: label/score/track_id/box_xyxy) is normalised into DetBox.

import type { DetBox, Pour, PourSize, StreamSpec, Verdict, VerdictStatus } from "../contracts";
import type { Segment } from "../types";

export interface ModelInputSize {
  width: number;
  height: number;
}

/** A det before it gets arrival info (seq/arrivedAt are added by the client). */
export interface ParsedDet {
  bay: string;
  model: string;
  t: number;
  frameIdx: number;
  boxes: DetBox[];
}

export type ValidRecord =
  | { type: "det"; det: ParsedDet; clampedBoxes: number }
  | { type: "pour"; pour: Pour }
  | { type: "verdict"; verdict: Verdict }
  | { type: "stream_added"; bay: string; spec: StreamSpec; t: number | null }
  | { type: "stream_removed"; bay: string; t: number | null };

export type ParseResult =
  | { ok: true; record: ValidRecord }
  | { ok: false; kind: "malformed"; reason: string; bay: string | null }
  | { ok: false; kind: "unknown"; type: string; bay: string | null };

/** Box classes named in the brief. Other non-empty classes are kept (drawn neutral by the
 *  overlay, D-104 as amended by the lead): a hidden recording may add a class, and dropping
 *  the record would also drop its cup boxes. */
export const KNOWN_CLASSES: ReadonlySet<string> = new Set(["cup", "hand"]);
const SIZES: ReadonlySet<string> = new Set(["S", "M", "L"]);
const STATUSES: ReadonlySet<string> = new Set(["ok", "void", "relabel"]);
/** How far past the model-input edge a box may reach and still be clamped (D-002). */
export const EDGE_TOLERANCE_FRACTION = 0.01;

type Obj = Record<string, unknown>;

const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
/** Site times are seconds since the session began. Past ~30 days is not a clock, it's junk
 *  (a plausibility bound, not a session length; D-108). */
const MAX_SITE_T = 30 * 24 * 3600;
const isTime = (v: unknown): v is number => isNum(v) && v >= 0 && v <= MAX_SITE_T;
const isId = (v: unknown): v is string => typeof v === "string" && v.trim().length > 0;

class Bad extends Error {}
const fail = (reason: string): never => {
  throw new Bad(reason);
};

/** Parse one SSE `data:` payload. */
export function parseRecord(
  data: string,
  seq: number,
  modelInput: ModelInputSize | null,
): ParseResult {
  let value: unknown;
  try {
    value = JSON.parse(data);
  } catch {
    return { ok: false, kind: "malformed", reason: "unparseable JSON", bay: null };
  }
  return parseValue(value, seq, modelInput);
}

/** Validate an already-decoded record. */
export function parseValue(
  value: unknown,
  seq: number,
  modelInput: ModelInputSize | null,
): ParseResult {
  if (!isObj(value)) return { ok: false, kind: "malformed", reason: "not an object", bay: null };
  const bay = isId(value.stream) ? value.stream : null;
  if (typeof value.type !== "string" || !value.type)
    return { ok: false, kind: "malformed", reason: "missing type", bay };
  try {
    switch (value.type) {
      case "det":
        return { ok: true, record: parseDet(value, modelInput) };
      case "pour":
        return { ok: true, record: { type: "pour", pour: parsePour(value, seq) } };
      case "verdict":
        return { ok: true, record: { type: "verdict", verdict: parseVerdict(value, seq) } };
      case "stream_added":
        return { ok: true, record: parseStreamAdded(value) };
      case "stream_removed":
        if (!isId(value.stream)) fail("stream_removed: bad stream");
        return {
          ok: true,
          record: { type: "stream_removed", bay: value.stream as string, t: optTime(value.t) },
        };
      default:
        return { ok: false, kind: "unknown", type: value.type, bay };
    }
  } catch (e) {
    return {
      ok: false,
      kind: "malformed",
      reason: e instanceof Bad ? e.message : "invalid record",
      bay,
    };
  }
}

function optTime(v: unknown): number | null {
  return isTime(v) ? v : null;
}

function parseDet(r: Obj, mi: ModelInputSize | null): ValidRecord {
  if (!isId(r.stream)) fail("det: bad stream");
  if (!isId(r.model)) fail("det: bad model");
  if (!isTime(r.t)) fail("det: bad t");
  if (!isNum(r.frame_idx) || r.frame_idx < 0) fail("det: bad frame_idx");
  // Primary schema: boxes[{cls,conf,track,bbox}]. Shadow schema: objects[{label,score,track_id,box_xyxy}].
  const primary = Array.isArray(r.boxes);
  const list = primary ? r.boxes : r.objects;
  if (!Array.isArray(list)) fail("det: no boxes/objects array");
  let clamped = 0;
  const boxes: DetBox[] = (list as unknown[]).map((b, i) => {
    if (!isObj(b)) fail(`det: box ${i} not an object`);
    const o = b as Obj;
    const cls = primary ? o.cls : o.label;
    const conf = primary ? o.conf : o.score;
    const track = primary ? o.track : o.track_id;
    const bbox = primary ? o.bbox : o.box_xyxy;
    if (typeof cls !== "string" || cls.trim() === "" || cls.length > 64)
      fail(`det: box ${i} bad class`);
    if (!isNum(conf) || conf < 0 || conf > 1) fail(`det: box ${i} bad conf`);
    if (!isNum(track)) fail(`det: box ${i} bad track`);
    const res = checkBbox(bbox, mi);
    if (typeof res === "string") fail(`det: box ${i} ${res}`);
    const { box, wasClamped } = res as { box: DetBox["bbox"]; wasClamped: boolean };
    if (wasClamped) clamped++;
    return { cls: cls as string, conf: conf as number, track: track as number, bbox: box };
  });
  return {
    type: "det",
    det: {
      bay: r.stream as string,
      model: r.model as string,
      t: r.t as number,
      frameIdx: r.frame_idx as number,
      boxes,
    },
    clampedBoxes: clamped,
  };
}

function checkBbox(
  v: unknown,
  mi: ModelInputSize | null,
): string | { box: DetBox["bbox"]; wasClamped: boolean } {
  if (!Array.isArray(v) || v.length !== 4 || !v.every(isNum)) return "bbox not 4 numbers";
  let [x1, y1, x2, y2] = v as number[];
  if (x2 <= x1 || y2 <= y1) return "bbox inverted or empty";
  if (!mi) return { box: [x1, y1, x2, y2], wasClamped: false };
  const tx = mi.width * EDGE_TOLERANCE_FRACTION;
  const ty = mi.height * EDGE_TOLERANCE_FRACTION;
  if (x1 < -tx || y1 < -ty || x2 > mi.width + tx || y2 > mi.height + ty)
    return "bbox outside model input";
  const c = (n: number, max: number) => Math.min(max, Math.max(0, n));
  const out: DetBox["bbox"] = [
    c(x1, mi.width),
    c(y1, mi.height),
    c(x2, mi.width),
    c(y2, mi.height),
  ];
  const wasClamped = out[0] !== x1 || out[1] !== y1 || out[2] !== x2 || out[3] !== y2;
  [x1, y1, x2, y2] = out;
  if (x2 <= x1 || y2 <= y1) return "bbox empty after clamp";
  return { box: out, wasClamped };
}

function parsePour(r: Obj, seq: number): Pour {
  if (!isId(r.id)) fail("pour: bad id");
  if (!isId(r.stream)) fail("pour: bad stream");
  if (!isId(r.model)) fail("pour: bad model");
  if (!isTime(r.t_start) || !isTime(r.t_end)) fail("pour: bad times");
  if ((r.t_end as number) < (r.t_start as number)) fail("pour: t_end before t_start");
  if (typeof r.size !== "string" || !SIZES.has(r.size)) fail("pour: bad size");
  return {
    id: r.id as string,
    bay: r.stream as string,
    model: r.model as string,
    tStart: r.t_start as number,
    tEnd: r.t_end as number,
    size: r.size as PourSize,
    seq,
  };
}

function parseVerdict(r: Obj, seq: number): Verdict {
  if (!isId(r.pour)) fail("verdict: bad pour");
  if (typeof r.status !== "string" || !STATUSES.has(r.status)) fail("verdict: bad status");
  if (!isTime(r.decided_at)) fail("verdict: bad decided_at");
  const hasSize = typeof r.size === "string" && SIZES.has(r.size);
  if (r.status === "relabel" && !hasSize) fail("verdict: relabel without size");
  return {
    pour: r.pour as string,
    status: r.status as VerdictStatus,
    decidedAt: r.decided_at as number,
    reason: typeof r.reason === "string" && r.reason ? r.reason : null,
    size: hasSize ? (r.size as PourSize) : null,
    seq,
  };
}

function parseStreamAdded(r: Obj): ValidRecord {
  if (!isId(r.stream)) fail("stream_added: bad stream");
  const spec = validateStreamSpec(r.manifest, r.stream as string);
  if (typeof spec === "string") fail(`stream_added: ${spec}`);
  return {
    type: "stream_added",
    bay: r.stream as string,
    spec: spec as StreamSpec,
    t: optTime(r.t),
  };
}

/** Validates a StreamSpec (from a stream_added record or /manifest). Returns a reason string if bad. */
export function validateStreamSpec(v: unknown, expectedId?: string): StreamSpec | string {
  if (!isObj(v)) return "manifest not an object";
  const id = v.id === undefined && expectedId ? expectedId : v.id;
  if (!isId(id)) return "bad id";
  if (expectedId !== undefined && id !== expectedId) return "id does not match stream";
  if (!isId(v.url)) return "bad url";
  if (!isNum(v.width) || v.width <= 0 || !isNum(v.height) || v.height <= 0) return "bad size";
  if (!isNum(v.fps) || v.fps <= 0) return "bad fps";
  if (!Array.isArray(v.segments)) return "no segments";
  const segments: Segment[] = [];
  for (const s of v.segments as unknown[]) {
    if (
      !isObj(s) ||
      !isTime(s.file_t) ||
      !isTime(s.site_t) ||
      !isNum(s.duration) ||
      s.duration <= 0
    )
      return "bad segment";
    segments.push({ file_t: s.file_t, site_t: s.site_t, duration: s.duration });
  }
  return { id, url: v.url as string, width: v.width, height: v.height, fps: v.fps, segments };
}
