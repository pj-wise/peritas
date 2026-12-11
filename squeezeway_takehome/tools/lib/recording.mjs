// Shared loader for a Squeezeway recording directory. Plain Node, no deps.
// Used by tools/recon.mjs and tools/groundtruth.mjs. Never imports from wall/.
import fs from "node:fs";
import path from "node:path";

export function parseArgs(argv = process.argv.slice(2)) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith("--")) continue;
    const next = argv[i + 1];
    out[a.slice(2)] = next != null && !next.startsWith("--") ? (i++, next) : true;
  }
  return out;
}

export function requireData(args) {
  if (!args.data || args.data === true) {
    console.error("usage: node <script> --data <recording dir> [--out <dir>]");
    process.exit(2);
  }
  return path.resolve(String(args.data));
}

export const isNum = (x) => typeof x === "number" && Number.isFinite(x);

// Reads manifest, faults (optional), and every events.jsonl line. Never throws on a bad line:
// each line comes back as {line, seq, arr, raw, rec, headError, jsonError}.
export function loadRecording(dir) {
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, "manifest.json"), "utf8"));
  let faults = {};
  try {
    faults = JSON.parse(fs.readFileSync(path.join(dir, "faults.json"), "utf8"));
  } catch {
    /* optional */
  }
  const text = fs.readFileSync(path.join(dir, "events.jsonl"), "utf8");
  const lines = [];
  text.split("\n").forEach((l, i) => {
    if (!l.trim()) return;
    const entry = {
      line: i + 1,
      seq: null,
      arr: null,
      raw: l,
      rec: null,
      headError: null,
      jsonError: null,
    };
    const tab = l.indexOf("\t");
    if (tab < 0) {
      entry.headError = "no TAB separator";
      lines.push(entry);
      return;
    }
    try {
      const h = JSON.parse(l.slice(0, tab));
      entry.seq = h.seq;
      entry.arr = h.arr;
    } catch (e) {
      entry.headError = "head not JSON: " + e.message;
    }
    entry.body = l.slice(tab + 1);
    try {
      entry.rec = JSON.parse(entry.body);
    } catch (e) {
      entry.jsonError = e.message;
    }
    lines.push(entry);
  });
  return { dir, name: path.basename(dir), manifest, faults, lines };
}

// Letterbox geometry for a stream inside model_input (fit: letterbox, centred).
export function letterbox(stream, mi) {
  const s = Math.min(mi.width / stream.width, mi.height / stream.height);
  const cw = stream.width * s,
    ch = stream.height * s;
  const ox = (mi.width - cw) / 2,
    oy = (mi.height - ch) / 2;
  return { scale: s, x0: ox, y0: oy, x1: ox + cw, y1: oy + ch };
}

export function quantile(sorted, q) {
  if (!sorted.length) return null;
  const pos = (sorted.length - 1) * q,
    lo = Math.floor(pos),
    hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

export function stats(values) {
  const s = values
    .filter(isNum)
    .slice()
    .sort((a, b) => a - b);
  if (!s.length) return { n: 0 };
  const r = (x) => Math.round(x * 1000) / 1000;
  return {
    n: s.length,
    min: r(s[0]),
    median: r(quantile(s, 0.5)),
    p95: r(quantile(s, 0.95)),
    p99: r(quantile(s, 0.99)),
    max: r(s[s.length - 1]),
  };
}
