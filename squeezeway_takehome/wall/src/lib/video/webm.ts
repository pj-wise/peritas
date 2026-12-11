// Minimal WebM (EBML) header reader: finds the first Cluster's byte offset and the Cues
// (file time -> cluster byte offset) from the bytes before the first cluster, which the
// site server always serves, even before the camera has footage. Pure; never throws.

export interface CuePoint {
  /** File time, seconds. */
  t: number;
  /** Absolute byte offset of the cluster that holds this keyframe. */
  pos: number;
}

export interface WebmIndex {
  /** Absolute byte offset of the first Cluster. Bytes [0, firstCluster) are the init segment. */
  firstCluster: number;
  /** Sorted by t, deduplicated by pos. Empty if the file has no Cues before its clusters. */
  cues: CuePoint[];
}

const ID_SEGMENT = 0x18538067;
const ID_INFO = 0x1549a966;
const ID_TIMECODE_SCALE = 0x2ad7b1;
const ID_CUES = 0x1c53bb6b;
const ID_CUE_POINT = 0xbb;
const ID_CUE_TIME = 0xb3;
const ID_CUE_TRACK_POSITIONS = 0xb7;
const ID_CUE_CLUSTER_POSITION = 0xf1;
const ID_CLUSTER = 0x1f43b675;

function readVint(
  b: Uint8Array,
  pos: number,
  keepMarker: boolean,
): { v: number; len: number } | null {
  if (pos >= b.length) return null;
  const first = b[pos];
  let len = 1;
  let mask = 0x80;
  while (len <= 8 && !(first & mask)) {
    len++;
    mask >>= 1;
  }
  if (len > 8 || pos + len > b.length) return null;
  let v = keepMarker ? first : first & (mask - 1);
  let allOnes = v === mask - 1;
  for (let i = 1; i < len; i++) {
    v = v * 256 + b[pos + i];
    if (b[pos + i] !== 0xff) allOnes = false;
  }
  return { v: !keepMarker && allOnes ? -1 : v, len };
}

function readUint(b: Uint8Array, pos: number, n: number): number {
  let x = 0;
  for (let k = 0; k < n; k++) x = x * 256 + b[pos + k];
  return x;
}

interface El {
  id: number;
  size: number; // -1 unknown
  body: number;
}

function readEl(b: Uint8Array, pos: number): El | null {
  const id = readVint(b, pos, true);
  if (!id) return null;
  const sz = readVint(b, pos + id.len, false);
  if (!sz) return null;
  return { id: id.v, size: sz.v, body: pos + id.len + sz.len };
}

export type ParseResult =
  { ok: true; index: WebmIndex } | { ok: false; need: number | null; why: string };

/** Parse the header bytes. If more bytes are needed, `need` is how many bytes to have in total. */
export function parseWebmHeader(b: Uint8Array): ParseResult {
  try {
    const ebml = readEl(b, 0);
    if (!ebml || ebml.size < 0) return { ok: false, need: 64, why: "short" };
    const segPos = ebml.body + ebml.size;
    const seg = readEl(b, segPos);
    if (!seg) return { ok: false, need: segPos + 16, why: "short" };
    if (seg.id !== ID_SEGMENT) return { ok: false, need: null, why: "no Segment" };
    const segData = seg.body;
    let scale = 1e6;
    let cues: CuePoint[] = [];
    let pos = segData;
    for (;;) {
      const el = readEl(b, pos);
      if (!el) return { ok: false, need: pos + 16, why: "short" };
      if (el.id === ID_CLUSTER) {
        cues.sort((x, y) => x.t - y.t);
        const seen = new Set<number>();
        cues = cues.filter((c) => (seen.has(c.pos) ? false : (seen.add(c.pos), true)));
        return { ok: true, index: { firstCluster: pos, cues } };
      }
      if (el.size < 0) return { ok: false, need: null, why: "unknown-size element before Cluster" };
      const end = el.body + el.size;
      if (el.id === ID_INFO || el.id === ID_CUES) {
        if (end > b.length) return { ok: false, need: end + 16, why: "short" };
        for (let p = el.body; p < end;) {
          const c = readEl(b, p);
          if (!c || c.size < 0) break;
          if (el.id === ID_INFO && c.id === ID_TIMECODE_SCALE) scale = readUint(b, c.body, c.size);
          if (el.id === ID_CUES && c.id === ID_CUE_POINT) {
            let t = NaN;
            let cp = NaN;
            for (let q = c.body; q < c.body + c.size;) {
              const d = readEl(b, q);
              if (!d || d.size < 0) break;
              if (d.id === ID_CUE_TIME) t = readUint(b, d.body, d.size);
              if (d.id === ID_CUE_TRACK_POSITIONS) {
                for (let r = d.body; r < d.body + d.size;) {
                  const e = readEl(b, r);
                  if (!e || e.size < 0) break;
                  if (e.id === ID_CUE_CLUSTER_POSITION) cp = readUint(b, e.body, e.size);
                  r = e.body + e.size;
                }
              }
              q = d.body + d.size;
            }
            if (Number.isFinite(t) && Number.isFinite(cp))
              cues.push({ t: (t * scale) / 1e9, pos: segData + cp });
          }
          p = c.body + c.size;
        }
      }
      pos = end;
    }
  } catch (e) {
    return { ok: false, need: null, why: String(e) };
  }
}

/** Byte offset of the cluster to start from to show file time t (greatest cue time <= t). */
export function clusterFor(index: WebmIndex, t: number): number {
  let pos = index.firstCluster;
  for (const c of index.cues) {
    if (c.t <= t + 1e-6) pos = c.pos;
    else break;
  }
  return pos;
}

/**
 * Conservative estimate of how many bytes of the file exist when the camera's newest
 * footage is at file time `edge`: linear interpolation between cue points (keyframes are
 * front-loaded, so linear under-estimates, which is the safe side). Infinity if unknown.
 */
export function bytesAvailable(
  index: WebmIndex,
  edge: number,
  total: number | null,
  fileEndT: number,
): number {
  if (edge < 0) return index.firstCluster;
  const cs = index.cues;
  if (!cs.length) return Infinity;
  if (edge < cs[0].t) return cs[0].pos;
  for (let i = 0; i < cs.length; i++) {
    const a = cs[i];
    const b = cs[i + 1];
    if (b && edge < b.t) return Math.floor(a.pos + ((edge - a.t) / (b.t - a.t)) * (b.pos - a.pos));
    if (!b) {
      if (total == null) return a.pos;
      if (edge >= fileEndT) return total;
      const span = Math.max(1e-3, fileEndT - a.t);
      return Math.floor(a.pos + ((edge - a.t) / span) * (total - a.pos));
    }
  }
  return Infinity;
}
