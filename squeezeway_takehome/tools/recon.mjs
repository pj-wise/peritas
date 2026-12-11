#!/usr/bin/env node
// Recon of a Squeezeway recording: events.jsonl structure, latency, malformed records,
// pours/verdicts traps, manifest + faults cross-check.
//   node tools/recon.mjs --data <recording dir> [--out tools/out]
// Writes <out>/<recording>-recon.json and prints a readable report.
import fs from "node:fs";
import path from "node:path";
import {
  parseArgs,
  requireData,
  loadRecording,
  letterbox,
  stats,
  isNum,
} from "./lib/recording.mjs";

const args = parseArgs();
const dir = requireData(args);
const outDir = path.resolve(
  args.out && args.out !== true
    ? String(args.out)
    : path.join(path.dirname(new URL(import.meta.url).pathname), "out"),
);
const R = loadRecording(dir);
const { manifest, faults, lines } = R;
const mi = manifest.model_input || {};
const duration = manifest.duration;
const KNOWN_TYPES = new Set(["det", "pour", "verdict", "stream_added", "stream_removed"]);
const KNOWN_CLS = new Set(["cup", "hand"]);
const SIZES = new Set(["S", "M", "L"]);
const STATUSES = new Set(["ok", "void", "relabel"]);
const EDGE_TOL = 0.01;
const PRIMARY = "v1"; // from manifest.defaults text; checked below
const r3 = (x) => Math.round(x * 1000) / 1000;

// ---- streams known to the wall (manifest + stream_added records) ----------------
const streams = new Map(manifest.streams.map((s) => [s.id, { ...s, source: "manifest" }]));
for (const e of lines)
  if (
    e.rec &&
    e.rec.type === "stream_added" &&
    e.rec.manifest &&
    e.rec.stream &&
    !streams.has(e.rec.stream)
  )
    streams.set(e.rec.stream, { ...e.rec.manifest, source: `stream_added seq ${e.seq}` });
const removedAt = {}; // stream -> arr of stream_removed
for (const e of lines)
  if (e.rec && e.rec.type === "stream_removed" && e.rec.stream) removedAt[e.rec.stream] = e.arr;
const addedAt = {};
for (const e of lines)
  if (e.rec && e.rec.type === "stream_added" && e.rec.stream) addedAt[e.rec.stream] = e.arr;
const hasFootage = (sid, t) => {
  const s = streams.get(sid);
  return !!s && (s.segments || []).some((g) => t >= g.site_t && t < g.site_t + g.duration);
};
const footageSpan = (s) => {
  const g = s.segments || [];
  return g.length
    ? [Math.min(...g.map((x) => x.site_t)), Math.max(...g.map((x) => x.site_t + x.duration))]
    : [0, 0];
};

// ---- malformed detection -----------------------------------------------------------
const malformed = []; // {seq, arr, line, type, stream, problems[], excerpt}
const warnings = []; // well-formed but suspicious: {seq, what}
function checkBox(b, i, sid, model, problems, warns) {
  const label = `box[${i}]`;
  if (!b || typeof b !== "object") {
    problems.push(`${label} not an object`);
    return;
  }
  const cls = b.cls ?? b.label,
    conf = b.conf ?? b.score,
    bbox = b.bbox ?? b.box_xyxy,
    track = b.track ?? b.track_id;
  if (typeof cls !== "string")
    problems.push(`${label}.cls missing/not string (${JSON.stringify(cls)})`);
  else if (!KNOWN_CLS.has(cls)) problems.push(`${label}.cls unknown value "${cls}"`);
  if (!isNum(conf)) problems.push(`${label}.conf not a number (${JSON.stringify(conf)})`);
  else if (conf < 0 || conf > 1) problems.push(`${label}.conf out of [0,1] (${conf})`);
  if (track != null && !Number.isInteger(track))
    problems.push(`${label}.track not integer (${JSON.stringify(track)})`);
  if (!Array.isArray(bbox) || bbox.length !== 4 || !bbox.every(isNum)) {
    problems.push(`${label}.bbox not 4 finite numbers (${JSON.stringify(bbox)})`);
    return;
  }
  const [x1, y1, x2, y2] = bbox;
  if (x2 <= x1 || y2 <= y1)
    problems.push(`${label}.bbox x2<=x1 or y2<=y1 (${JSON.stringify(bbox)})`);
  // Detectors overshoot the input edge by a pixel or so; that is clamp-worthy, not malformed.
  // Tolerance is relative to model_input (1%), not a fixed pixel count.
  const tx = mi.width * EDGE_TOL,
    ty = mi.height * EDGE_TOL;
  if (x1 < -tx || y1 < -ty || x2 > mi.width + tx || y2 > mi.height + ty)
    problems.push(
      `${label}.bbox outside ${mi.width}x${mi.height} model space (${JSON.stringify(bbox)})`,
    );
  else if (x1 < 0 || y1 < 0 || x2 > mi.width || y2 > mi.height)
    warns.push(`${label}.bbox overshoots model edge by <=1% (clamp): ${JSON.stringify(bbox)}`);
  const s = streams.get(sid);
  if (s && mi.width) {
    const lb = letterbox(s, mi);
    const inPad = x1 < lb.x0 - 0.5 || y1 < lb.y0 - 0.5 || x2 > lb.x1 + 0.5 || y2 > lb.y1 + 0.5;
    if (inPad && !problems.some((p) => p.startsWith(`${label}.bbox outside`)))
      warns.push(
        `${label}.bbox extends into letterbox padding (content ${lb.x0},${lb.y0}-${lb.x1},${lb.y1}): ${JSON.stringify(bbox)}`,
      );
  }
}

const recs = []; // well-formed-enough records {seq, arr, rec, ok}
let prevSeq = null,
  prevArr = null;
const seqIssues = [];
for (const e of lines) {
  const problems = [],
    warns = [];
  if (e.headError) problems.push(e.headError);
  if (!Number.isInteger(e.seq)) problems.push(`head.seq not integer (${JSON.stringify(e.seq)})`);
  if (!isNum(e.arr)) problems.push(`head.arr not number`);
  if (Number.isInteger(e.seq)) {
    if (prevSeq != null && e.seq !== prevSeq + 1)
      seqIssues.push({
        seq: e.seq,
        prev: prevSeq,
        kind: e.seq <= prevSeq ? "non-monotonic" : "gap",
      });
    prevSeq = e.seq;
  }
  if (isNum(e.arr)) {
    if (prevArr != null && e.arr < prevArr)
      seqIssues.push({ seq: e.seq, kind: "arr decreases", prev: prevArr, arr: e.arr });
    prevArr = e.arr;
  }
  const rec = e.rec;
  if (e.jsonError) problems.push(`record JSON does not parse (${e.jsonError})`);
  else if (!rec || typeof rec !== "object" || Array.isArray(rec))
    problems.push("record not an object");
  else {
    if (!/^\{"type":/.test(e.body))
      warns.push(
        "non-compact JSON formatting (spaces after separators) - hand-written/injected record?",
      );
    const ty = rec.type;
    if (!KNOWN_TYPES.has(ty)) problems.push(`unknown type ${JSON.stringify(ty)}`);
    const sid = rec.stream;
    const streamCheck = () => {
      if (typeof sid !== "string") problems.push(`stream missing/not string`);
      else if (!streams.has(sid)) problems.push(`unknown stream "${sid}"`);
      else if (removedAt[sid] != null && e.arr >= removedAt[sid])
        warns.push(`record for stream "${sid}" after its stream_removed`);
    };
    if (ty === "det") {
      streamCheck();
      if (typeof rec.model !== "string") problems.push("model missing");
      if (!isNum(rec.t)) problems.push(`t not a number (${JSON.stringify(rec.t)})`);
      else if (rec.t < 0 || (isNum(duration) && rec.t > duration))
        problems.push(`t outside session (${rec.t})`);
      if (!Number.isInteger(rec.frame_idx) || rec.frame_idx < 0)
        problems.push(`frame_idx not a non-negative integer (${JSON.stringify(rec.frame_idx)})`);
      const list = rec.boxes ?? rec.objects;
      if (rec.boxes === undefined && rec.objects !== undefined)
        warns.push(
          `det uses "objects"/label/score/track_id/box_xyxy schema instead of "boxes"/cls/conf/track/bbox`,
        );
      if (!Array.isArray(list)) problems.push(`boxes missing/not array`);
      else list.forEach((b, i) => checkBox(b, i, sid, rec.model, problems, warns));
    } else if (ty === "pour") {
      streamCheck();
      if (typeof rec.id !== "string" || !rec.id) problems.push("id missing");
      if (typeof rec.model !== "string") problems.push("model missing");
      for (const k of ["t_start", "t_end"])
        if (!isNum(rec[k])) problems.push(`${k} not a number (${JSON.stringify(rec[k])})`);
      if (isNum(rec.t_start) && isNum(rec.t_end) && rec.t_end < rec.t_start)
        problems.push(`t_end < t_start`);
      if (isNum(rec.t_end) && isNum(e.arr) && rec.t_end > e.arr)
        problems.push(`t_end in the future of arrival`);
      if (!SIZES.has(rec.size)) problems.push(`size not S/M/L (${JSON.stringify(rec.size)})`);
    } else if (ty === "verdict") {
      if (typeof rec.pour !== "string" || !rec.pour) problems.push("pour id missing");
      if (!STATUSES.has(rec.status))
        problems.push(`status unknown (${JSON.stringify(rec.status)})`);
      if (!isNum(rec.decided_at))
        problems.push(`decided_at not a number (${JSON.stringify(rec.decided_at)})`);
      else if (isNum(e.arr) && rec.decided_at > e.arr)
        warns.push(`decided_at ${rec.decided_at} is after arrival ${e.arr}`);
      if (rec.status === "relabel" && !SIZES.has(rec.size))
        problems.push(`relabel without valid size (${JSON.stringify(rec.size)})`);
    } else if (ty === "stream_added") {
      if (typeof sid !== "string") problems.push("stream missing");
      const m = rec.manifest;
      if (!m || typeof m !== "object") problems.push("manifest missing");
      else {
        if (m.id !== sid) problems.push(`manifest.id (${m.id}) != stream (${sid})`);
        if (!Array.isArray(m.segments)) problems.push("manifest has no segments");
        for (const k of ["width", "height", "fps"])
          if (!isNum(m[k])) problems.push(`manifest.${k} not number`);
        if (typeof m.url !== "string") problems.push("manifest.url missing");
      }
    } else if (ty === "stream_removed") {
      if (typeof sid !== "string") problems.push("stream missing");
      else if (!streams.has(sid)) problems.push(`removes unknown stream "${sid}"`);
    }
  }
  const excerpt = (e.body ?? e.raw).slice(0, 160);
  if (problems.length)
    malformed.push({
      seq: e.seq,
      arr: e.arr,
      line: e.line,
      type: rec?.type ?? null,
      stream: rec?.stream ?? null,
      problems,
      excerpt,
    });
  for (const w of warns)
    warnings.push({
      seq: e.seq,
      arr: e.arr,
      type: rec?.type,
      stream: rec?.stream,
      model: rec?.model,
      what: w,
    });
  recs.push({ ...e, ok: problems.length === 0 });
}

// ---- counts ------------------------------------------------------------------------
const good = recs.filter((r) => r.rec && typeof r.rec === "object");
const countBy = (arr, f) =>
  arr.reduce((m, x) => {
    const k = f(x);
    m[k] = (m[k] || 0) + 1;
    return m;
  }, {});
const counts = {
  lines: lines.length,
  byType: countBy(good, (r) => r.rec.type),
  byStreamType: countBy(good, (r) => `${r.rec.stream ?? "-"} ${r.rec.type}`),
  byModelType: countBy(good, (r) => `${r.rec.model ?? "-"} ${r.rec.type}`),
  byStreamModelType: countBy(
    good.filter((r) => r.rec.model),
    (r) => `${r.rec.stream} ${r.rec.model} ${r.rec.type}`,
  ),
};

// ---- dets ----------------------------------------------------------------------------
const dets = good.filter((r) => r.ok && r.rec.type === "det");
const perBay = {};
for (const sid of streams.keys()) perBay[sid] = {};
const models = [...new Set(dets.map((d) => d.rec.model))];
const detReport = {};
for (const [sid, s] of streams) {
  for (const model of models) {
    const ds = dets.filter((d) => d.rec.stream === sid && d.rec.model === model);
    if (!ds.length) continue;
    const lat = ds.map((d) => d.arr - d.rec.t);
    let ooo = 0,
      maxT = -Infinity;
    const oooExamples = [];
    for (const d of ds) {
      if (d.rec.t < maxT) {
        ooo++;
        if (oooExamples.length < 3) oooExamples.push(d.seq);
      }
      maxT = Math.max(maxT, d.rec.t);
    }
    // dropouts: gaps > 1 s in det t while footage exists
    const ts = [...new Set(ds.map((d) => d.rec.t))].sort((a, b) => a - b);
    const [fs0, fs1] = footageSpan(s);
    const pts = [fs0, ...ts, fs1];
    const dropouts = [];
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1],
        b = pts[i];
      if (b - a > 1) {
        // portion of the gap with footage
        let covered = 0;
        for (let x = a; x < b; x += 0.05) if (hasFootage(sid, x)) covered += 0.05;
        if (covered > 1)
          dropouts.push({
            from: r3(a),
            to: r3(b),
            gap: r3(b - a),
            footage_s: r3(covered),
            noFootageInside: covered < b - a - 0.1,
          });
      }
    }
    // frame_idx vs t: frame_idx compared with file-time*fps and site-time*fps
    const fps = s.fps;
    const fileT = (t) => {
      for (const g of s.segments || [])
        if (t >= g.site_t - 1e-6 && t < g.site_t + g.duration + 1e-6)
          return g.file_t + (t - g.site_t);
      return null;
    };
    let mismatchSite = 0,
      mismatchFile = 0;
    const fiExamples = [];
    for (const d of ds) {
      const ms = Math.abs(d.rec.frame_idx - d.rec.t * fps) > 1.5;
      const ft = fileT(d.rec.t);
      const mf = ft == null || Math.abs(d.rec.frame_idx - ft * fps) > 1.5;
      if (ms) mismatchSite++;
      if (mf) mismatchFile++;
      if (ms && mf && fiExamples.length < 5)
        fiExamples.push({
          seq: d.seq,
          t: d.rec.t,
          frame_idx: d.rec.frame_idx,
          t_x_fps: r3(d.rec.t * fps),
          fileT_x_fps: ft == null ? null : r3(ft * fps),
        });
    }
    const outsideFootage = ds.filter((d) => !hasFootage(sid, d.rec.t));
    const withBoxes = ds.filter((d) => (d.rec.boxes ?? d.rec.objects ?? []).length);
    const conf = [],
      cls = {},
      tracks = new Set();
    for (const d of ds)
      for (const b of d.rec.boxes ?? d.rec.objects ?? []) {
        conf.push(b.conf ?? b.score);
        const c = b.cls ?? b.label;
        cls[c] = (cls[c] || 0) + 1;
        tracks.add(b.track ?? b.track_id);
      }
    const dupFrames = countBy(ds, (d) => d.rec.t);
    const dupT = Object.entries(dupFrames).filter(([, n]) => n > 1).length;
    // detection cadence
    const dts = [];
    for (let i = 1; i < ts.length; i++) dts.push(ts[i] - ts[i - 1]);
    detReport[`${sid} ${model}`] = {
      n: ds.length,
      withBoxes: withBoxes.length,
      latency: stats(lat),
      outOfOrder: ooo,
      outOfOrderRate: r3(ooo / ds.length),
      oooExamples,
      tRange: [r3(ts[0]), r3(ts[ts.length - 1])],
      cadence: stats(dts),
      duplicateT: dupT,
      dropouts,
      frameIdx: {
        fps,
        mismatchVsSiteT: mismatchSite,
        mismatchVsFileT: mismatchFile,
        bothMismatchExamples: fiExamples,
      },
      detsOutsideFootage: outsideFootage.length,
      outsideFootageT: outsideFootage.length
        ? [
            r3(Math.min(...outsideFootage.map((d) => d.rec.t))),
            r3(Math.max(...outsideFootage.map((d) => d.rec.t))),
          ]
        : null,
      conf: stats(conf),
      cls,
      tracks: [...tracks].sort((a, b) => a - b),
    };
  }
}
const allLat = dets.filter((d) => d.rec.model === PRIMARY).map((d) => d.arr - d.rec.t);
const allLatAny = dets.map((d) => d.arr - d.rec.t);

// shadow vs primary: are shadow dets copies of primary dets?
const shadowCompare = {};
for (const model of models.filter((m) => m !== PRIMARY)) {
  const sh = dets.filter((d) => d.rec.model === model);
  let same = 0,
    diff = 0;
  const lagArr = [];
  const key = (d) => `${d.rec.stream}|${d.rec.t}`;
  const prim = new Map(dets.filter((d) => d.rec.model === PRIMARY).map((d) => [key(d), d]));
  for (const d of sh) {
    const p = prim.get(key(d));
    if (!p) {
      diff++;
      continue;
    }
    const a = JSON.stringify((p.rec.boxes || []).map((b) => [b.cls, b.conf, b.track, b.bbox]));
    const b = JSON.stringify(
      (d.rec.objects || d.rec.boxes || []).map((o) => [
        o.label ?? o.cls,
        o.score ?? o.conf,
        o.track_id ?? o.track,
        o.box_xyxy ?? o.bbox,
      ]),
    );
    if (a === b) same++;
    else diff++;
    lagArr.push(d.arr - p.arr);
  }
  shadowCompare[model] = {
    n: sh.length,
    streams: [...new Set(sh.map((d) => d.rec.stream))],
    identicalToPrimary: same,
    different: diff,
    arrLagVsPrimary: stats(lagArr),
  };
}

// bursts: >5 records with the same arr
const byArr = countBy(good, (r) => r.arr);
const bursts = Object.entries(byArr)
  .filter(([, n]) => n > 5)
  .map(([a, n]) => ({
    arr: Number(a),
    n,
    streams: countBy(
      good.filter((r) => r.arr === Number(a)),
      (r) => r.rec.stream,
    ),
  }))
  .sort((a, b) => a.arr - b.arr);
// near-bursts: windows of 50 ms with many records from one stream
const burstWindows = [];
for (const sid of streams.keys()) {
  const ds = dets.filter((d) => d.rec.stream === sid && d.rec.model === PRIMARY);
  for (let i = 0, j = 0; i < ds.length; i++) {
    while (ds[i].arr - ds[j].arr > 0.05) j++;
    if (
      i - j + 1 >= 6 &&
      (!burstWindows.length ||
        burstWindows[burstWindows.length - 1].stream !== sid ||
        ds[i].arr - burstWindows[burstWindows.length - 1].arr > 0.5)
    )
      burstWindows.push({
        stream: sid,
        arr: ds[i].arr,
        n: i - j + 1,
        seqs: [ds[j].seq, ds[i].seq],
      });
  }
}

// boxes that reach into the frame-stamp strip (strip height in frame px from <out>/<rec>-video.json if present, or --strip-px)
let stripPx = args["strip-px"] && args["strip-px"] !== true ? Number(args["strip-px"]) : null;
try {
  if (stripPx == null) {
    const v = JSON.parse(fs.readFileSync(path.join(outDir, `${R.name}-video.json`), "utf8"));
    stripPx = Math.max(...v.streams.map((x) => x.stamp?.stripHeight || 0));
  }
} catch {
  /* run tools/video.mjs first */
}
const stripOverlap = {};
if (stripPx)
  for (const d of dets) {
    const s = streams.get(d.rec.stream);
    const lb = letterbox(s, mi);
    const stripBottomModel = lb.y0 + stripPx * lb.scale;
    for (const b of d.rec.boxes ?? d.rec.objects ?? []) {
      const bb = b.bbox ?? b.box_xyxy;
      if (bb[1] < stripBottomModel) {
        const k = `${d.rec.stream} ${d.rec.model}`;
        (stripOverlap[k] ||= { boxes: 0, firstSeqs: [] }).boxes++;
        if (stripOverlap[k].firstSeqs.length < 5) stripOverlap[k].firstSeqs.push(d.seq);
      }
    }
  }

// arrival stalls: per bay, primary det arrivals pausing > 1 s while footage exists, then the backlog
const stalls = [];
for (const sid of streams.keys()) {
  const ds = dets.filter((d) => d.rec.stream === sid && d.rec.model === PRIMARY);
  for (let i = 1; i < ds.length; i++) {
    const a = ds[i - 1].arr,
      b = ds[i].arr;
    if (b - a <= 1) continue;
    const flushed = ds.filter((d) => d.arr >= b && d.arr <= b + 1 && d.rec.t < b - 0.5);
    stalls.push({
      stream: sid,
      arrFrom: a,
      arrTo: b,
      tGapCovered: flushed.length
        ? [Math.min(...flushed.map((d) => d.rec.t)), Math.max(...flushed.map((d) => d.rec.t))]
        : null,
      flushedCount: flushed.length,
      flushedSeqs: flushed.length ? [flushed[0].seq, flushed[flushed.length - 1].seq] : null,
      footageDuringStall: hasFootage(sid, (a + b) / 2),
      maxLatency: flushed.length ? r3(Math.max(...flushed.map((d) => d.arr - d.rec.t))) : null,
    });
  }
}
// two det records for the same (stream, model, t): includes malformed ones, which arrive first
const sameFrame = {};
for (const r of good)
  if (r.rec.type === "det" && r.rec.stream && isNum(r.rec.t))
    (sameFrame[`${r.rec.stream}|${r.rec.model}|${r.rec.t}`] ||= []).push(r);
const duplicateFrames = Object.entries(sameFrame)
  .filter(([, v]) => v.length > 1)
  .map(([k, v]) => ({
    key: k,
    seqs: v.map((r) => ({
      seq: r.seq,
      arr: r.arr,
      ok: r.ok,
      boxes: (r.rec.boxes ?? r.rec.objects ?? []).length,
    })),
  }));
const zeroLatency = good
  .filter((r) => r.rec.type === "det" && isNum(r.rec.t) && r.arr - r.rec.t < 0.001)
  .map((r) => ({ seq: r.seq, stream: r.rec.stream, t: r.rec.t, ok: r.ok }));

// ---- pours / verdicts -------------------------------------------------------------
const pours = good.filter((r) => r.ok && r.rec.type === "pour");
const verdicts = good.filter((r) => r.ok && r.rec.type === "verdict");
const poursById = {};
for (const p of pours) (poursById[p.rec.id] ||= []).push(p);
const dupPours = Object.entries(poursById)
  .filter(([, ps]) => ps.length > 1)
  .map(([id, ps]) => ({
    id,
    seqs: ps.map((p) => p.seq),
    identical: new Set(ps.map((p) => JSON.stringify(p.rec))).size === 1,
    diffs: ps.map((p) => ({
      seq: p.seq,
      arr: p.arr,
      stream: p.rec.stream,
      model: p.rec.model,
      t_start: p.rec.t_start,
      t_end: p.rec.t_end,
      size: p.rec.size,
    })),
  }));
const pourReport = {
  perStreamModel: countBy(pours, (p) => `${p.rec.stream} ${p.rec.model}`),
  uniqueIds: Object.keys(poursById).length,
  duplicates: dupPours,
  arrMinusTEnd: stats(pours.map((p) => p.arr - p.rec.t_end)),
  durations: stats(pours.map((p) => p.rec.t_end - p.rec.t_start)),
  sizes: countBy(pours, (p) => p.rec.size),
  withoutFootage: pours
    .filter(
      (p) => !hasFootage(p.rec.stream, p.rec.t_start) || !hasFootage(p.rec.stream, p.rec.t_end),
    )
    .map((p) => ({
      seq: p.seq,
      id: p.rec.id,
      stream: p.rec.stream,
      t_start: p.rec.t_start,
      t_end: p.rec.t_end,
      startHasFootage: hasFootage(p.rec.stream, p.rec.t_start),
      endHasFootage: hasFootage(p.rec.stream, p.rec.t_end),
    })),
  onRemovedStream: pours
    .filter((p) => removedAt[p.rec.stream] != null && p.arr >= removedAt[p.rec.stream])
    .map((p) => ({ seq: p.seq, id: p.rec.id })),
  idStreamMismatch: pours
    .filter((p) => !p.rec.id.includes(p.rec.stream))
    .map((p) => ({ seq: p.seq, id: p.rec.id, stream: p.rec.stream })),
  overlapsSameBay: [],
};
for (const sid of streams.keys())
  for (const model of models) {
    const ps = pours
      .filter((p) => p.rec.stream === sid && p.rec.model === model)
      .sort((a, b) => a.rec.t_start - b.rec.t_start);
    for (let i = 1; i < ps.length; i++)
      if (ps[i].rec.t_start < ps[i - 1].rec.t_end && ps[i].rec.id !== ps[i - 1].rec.id)
        pourReport.overlapsSameBay.push({ a: ps[i - 1].rec.id, b: ps[i].rec.id });
  }
// pours vs dets: is there a cup det on that bay during the pour?
pourReport.cupDetsDuringPour = pours
  .filter((p) => p.rec.model === PRIMARY)
  .map((p) => {
    const n = dets.filter(
      (d) =>
        d.rec.stream === p.rec.stream &&
        d.rec.model === PRIMARY &&
        d.rec.t >= p.rec.t_start &&
        d.rec.t <= p.rec.t_end &&
        (d.rec.boxes || []).some((b) => b.cls === "cup"),
    ).length;
    return { id: p.rec.id, n };
  })
  .filter((x) => x.n === 0);

const vByPour = {};
for (const v of verdicts) (vByPour[v.rec.pour] ||= []).push(v);
const firstPourArr = (id) => (poursById[id] ? Math.min(...poursById[id].map((p) => p.arr)) : null);
const verdictReport = {
  n: verdicts.length,
  statuses: countBy(verdicts, (v) => v.rec.status),
  reasons: countBy(
    verdicts.filter((v) => v.rec.reason != null),
    (v) => v.rec.reason,
  ),
  multiple: Object.entries(vByPour)
    .filter(([, vs]) => vs.length > 1)
    .map(([pour, vs]) => ({
      pour,
      chain: vs.map((v) => ({
        seq: v.seq,
        arr: v.arr,
        status: v.rec.status,
        size: v.rec.size,
        decided_at: v.rec.decided_at,
      })),
    })),
  arrivalOrderTrap: [],
  beforePour: [],
  unknownPour: [],
  onShadowPour: [],
  tiesDecidedAt: [],
  arrMinusDecided: stats(verdicts.map((v) => v.arr - v.rec.decided_at)),
  decidedBeforePourEnd: [],
};
for (const [pour, vs] of Object.entries(vByPour)) {
  for (let i = 1; i < vs.length; i++)
    if (vs[i].rec.decided_at < vs[i - 1].rec.decided_at)
      verdictReport.arrivalOrderTrap.push({
        pour,
        lateArrival: vs[i].seq,
        earlierArrival: vs[i - 1].seq,
      });
  const ds = vs.map((v) => v.rec.decided_at);
  if (new Set(ds).size !== ds.length)
    verdictReport.tiesDecidedAt.push({ pour, seqs: vs.map((v) => v.seq) });
  const pa = firstPourArr(pour);
  if (pa == null) verdictReport.unknownPour.push({ pour, seqs: vs.map((v) => v.seq) });
  else
    for (const v of vs)
      if (v.arr < pa || (v.arr === pa && v.seq < poursById[pour][0].seq))
        verdictReport.beforePour.push({ pour, verdictSeq: v.seq, verdictArr: v.arr, pourArr: pa });
  if (poursById[pour] && poursById[pour].every((p) => p.rec.model !== PRIMARY))
    verdictReport.onShadowPour.push({ pour, seqs: vs.map((v) => v.seq) });
  if (poursById[pour])
    for (const v of vs)
      if (v.rec.decided_at < Math.max(...poursById[pour].map((p) => p.rec.t_end)))
        verdictReport.decidedBeforePourEnd.push({ pour, seq: v.seq });
}
verdictReport.poursWithoutVerdict = Object.keys(poursById).filter(
  (id) => !vByPour[id] && poursById[id].some((p) => p.rec.model === PRIMARY),
);

// ---- stream add/remove vs faults ----------------------------------------------------
const lifecycle = {
  eventsAdded: good
    .filter((r) => r.rec.type === "stream_added")
    .map((r) => ({ seq: r.seq, arr: r.arr, stream: r.rec.stream, manifest: r.rec.manifest })),
  eventsRemoved: good
    .filter((r) => r.rec.type === "stream_removed")
    .map((r) => ({ seq: r.seq, arr: r.arr, stream: r.rec.stream })),
  faultsAdded: Object.fromEntries(
    Object.entries(faults.added || {}).map(([k, v]) => [
      k,
      { at: v.at, hasSegments: Array.isArray(v.manifest?.segments) },
    ]),
  ),
  faultsRemoved: faults.removed || {},
};

// ---- manifest ------------------------------------------------------------------------
const manifestReport = {
  site: manifest.site,
  duration,
  model_input: mi,
  defaults: manifest.defaults,
  defaultsDeclarePrimary: (manifest.defaults || []).some((d) => /v1/.test(d)),
  streams: manifest.streams.map((s) => {
    const lb = letterbox(s, mi);
    const segs = s.segments || [];
    const gaps = [];
    const sorted = [...segs].sort((a, b) => a.site_t - b.site_t);
    if (sorted.length && sorted[0].site_t > 0) gaps.push([0, sorted[0].site_t]);
    for (let i = 1; i < sorted.length; i++) {
      const e0 = sorted[i - 1].site_t + sorted[i - 1].duration;
      if (sorted[i].site_t > e0) gaps.push([r3(e0), sorted[i].site_t]);
    }
    const end = sorted.length
      ? sorted[sorted.length - 1].site_t + sorted[sorted.length - 1].duration
      : 0;
    if (isNum(duration) && end < duration) gaps.push([r3(end), duration]);
    return {
      id: s.id,
      url: s.url,
      size: `${s.width}x${s.height}`,
      fps: s.fps,
      segments: segs,
      multiSegment: segs.length > 1,
      fileTNeSiteT: segs.some((g) => g.file_t !== g.site_t),
      noFootage: gaps,
      letterbox: lb,
    };
  }),
};

const report = {
  recording: R.name,
  manifest: manifestReport,
  faults,
  counts,
  sequence: {
    first: lines[0]?.seq,
    last: lines[lines.length - 1]?.seq,
    issues: seqIssues,
    note:
      lines[0]?.seq === 0
        ? "first seq is 0: wall must use since=-1"
        : `first seq is ${lines[0]?.seq}: since=0 or since=-1 both get everything`,
  },
  latency: {
    primaryAll: stats(allLat),
    allModels: stats(allLatAny),
    perBayModel: Object.fromEntries(Object.entries(detReport).map(([k, v]) => [k, v.latency])),
  },
  dets: detReport,
  stripPx,
  stripOverlap,
  shadowCompare,
  bursts,
  burstWindows,
  stalls,
  duplicateFrames,
  zeroLatency,
  pours: pourReport,
  verdicts: verdictReport,
  lifecycle,
  malformed,
  warnings,
};

fs.mkdirSync(outDir, { recursive: true });
const outFile = path.join(outDir, `${R.name}-recon.json`);
fs.writeFileSync(outFile, JSON.stringify(report, null, 1));

// ---- print ----------------------------------------------------------------------------
const P = console.log;
P(`# recon ${R.name}  (${lines.length} lines) -> ${path.relative(process.cwd(), outFile)}`);
P(
  `sequence: first ${report.sequence.first}, last ${report.sequence.last}; issues: ${seqIssues.length ? JSON.stringify(seqIssues) : "none"}`,
);
P(`types: ${JSON.stringify(counts.byType)}  models: ${JSON.stringify(counts.byModelType)}`);
P(`\n## manifest`);
for (const s of manifestReport.streams)
  P(
    `  ${s.id} ${s.size} @${s.fps} segs=${JSON.stringify(s.segments.map((g) => [g.file_t, g.site_t, g.duration]))} noFootage=${JSON.stringify(s.noFootage)} letterbox=${JSON.stringify(s.letterbox)}`,
  );
P(`\n## det latency (arr - t), primary all: ${JSON.stringify(report.latency.primaryAll)}`);
for (const [k, v] of Object.entries(detReport))
  P(
    `  ${k}: n=${v.n} boxes=${v.withBoxes} lat=${JSON.stringify(v.latency)} ooo=${v.outOfOrder} (${v.outOfOrderRate}) cadence.median=${v.cadence.median} dupT=${v.duplicateT} outsideFootage=${v.detsOutsideFootage}${v.outsideFootageT ? JSON.stringify(v.outsideFootageT) : ""}\n     cls=${JSON.stringify(v.cls)} conf=${JSON.stringify(v.conf)} tracks=${JSON.stringify(v.tracks)}\n     frame_idx mismatch vsSite=${v.frameIdx.mismatchVsSiteT} vsFile=${v.frameIdx.mismatchVsFileT} ex=${JSON.stringify(v.frameIdx.bothMismatchExamples)}\n     dropouts=${JSON.stringify(v.dropouts)}`,
  );
P(`\n## boxes reaching into the ${stripPx}px stamp strip: ${JSON.stringify(stripOverlap)}`);
P(`\n## shadow vs primary: ${JSON.stringify(shadowCompare)}`);
P(`\n## bursts (>5 same arr): ${JSON.stringify(bursts)}`);
P(`## arrival stalls (>1 s without primary dets, then a flush): ${JSON.stringify(stalls)}`);
P(`## duplicate (stream,model,t) det records: ${JSON.stringify(duplicateFrames)}`);
P(`## zero-latency dets (arr == t): ${JSON.stringify(zeroLatency)}`);
P(`## burst windows (>=6 primary dets of one bay in 50 ms): ${JSON.stringify(burstWindows)}`);
P(
  `\n## pours: ${JSON.stringify({ ...pourReport, cupDetsDuringPour: pourReport.cupDetsDuringPour }, null, 0)}`,
);
P(`\n## verdicts: ${JSON.stringify(verdictReport)}`);
P(`\n## lifecycle: ${JSON.stringify(lifecycle)}`);
P(`\n## malformed (${malformed.length})`);
for (const m of malformed)
  P(
    `  seq ${m.seq} arr ${m.arr} line ${m.line} [${m.type ?? "?"} ${m.stream ?? ""}] ${m.problems.join("; ")}\n     ${m.excerpt}`,
  );
const wsum = countBy(
  warnings,
  (w) =>
    `${w.what.replace(/:.*$/, "").replace(/box\[\d+\]/, "box")} [${w.stream} ${w.model ?? ""}]`,
);
P(`\n## warnings (${warnings.length}) summary: ${JSON.stringify(wsum, null, 1)}`);
for (const w of warnings.filter((w) => !/objects/.test(w.what)).slice(0, 40))
  P(`  seq ${w.seq} [${w.type} ${w.stream} ${w.model ?? ""}] ${w.what}`);
