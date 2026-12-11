#!/usr/bin/env node
// Independent ground-truth cup counter for a Squeezeway recording. Does NOT import from wall/.
//   node tools/groundtruth.mjs --data <recording dir> [--out tools/out] [--at <site time>] [--primary <model>]
// Writes <out>/<recording>-truth.json: per-bay final counts + a timeline of count changes by arrival.
//
// Rules (brief Defaults):
//   cup  <=>  pour.model is primary  AND  effective verdict != void
//   effective verdict = greatest decided_at; ties broken by higher seq
//   duplicate pour ids are counted once
// Where a rule is ambiguous we compute both readings and flag it (see `ambiguities`).
import fs from "node:fs";
import path from "node:path";
import { parseArgs, requireData, loadRecording, isNum } from "./lib/recording.mjs";

const args = parseArgs();
const dir = requireData(args);
const outDir = path.resolve(
  args.out && args.out !== true
    ? String(args.out)
    : path.join(path.dirname(new URL(import.meta.url).pathname), "out"),
);
const R = loadRecording(dir);
const { manifest, lines } = R;

// Primary model: from --primary, else from the Defaults text ("model != v1"), else "v1" as the brief states.
const fromDefaults = (manifest.defaults || [])
  .map((d) => /model\s*!=\s*([A-Za-z0-9_.-]+)/.exec(d))
  .find(Boolean);
const PRIMARY =
  args.primary && args.primary !== true
    ? String(args.primary)
    : fromDefaults
      ? fromDefaults[1]
      : "v1";
const SIZES = new Set(["S", "M", "L"]);
const STATUSES = new Set(["ok", "void", "relabel"]);

// ---- validate and order -------------------------------------------------------------------
const dropped = [];
const recs = [];
for (const e of lines) {
  const r = e.rec;
  if (!Number.isInteger(e.seq) || !isNum(e.arr) || !r || typeof r !== "object") {
    dropped.push({ seq: e.seq, why: e.jsonError ? "unparseable" : "bad head/record" });
    continue;
  }
  if (r.type === "pour") {
    if (
      typeof r.id !== "string" ||
      !r.id ||
      typeof r.stream !== "string" ||
      typeof r.model !== "string" ||
      !isNum(r.t_start) ||
      !isNum(r.t_end) ||
      r.t_end < r.t_start ||
      !SIZES.has(r.size)
    ) {
      dropped.push({ seq: e.seq, why: "invalid pour" });
      continue;
    }
  } else if (r.type === "verdict") {
    if (
      typeof r.pour !== "string" ||
      !STATUSES.has(r.status) ||
      !isNum(r.decided_at) ||
      (r.status === "relabel" && !SIZES.has(r.size))
    ) {
      dropped.push({ seq: e.seq, why: "invalid verdict" });
      continue;
    }
  } else if (r.type === "stream_added" || r.type === "stream_removed") {
    if (typeof r.stream !== "string") {
      dropped.push({ seq: e.seq, why: `invalid ${r.type}` });
      continue;
    }
  } else continue; // dets etc. do not affect counts
  recs.push({ seq: e.seq, arr: e.arr, rec: r });
}
recs.sort((a, b) => a.seq - b.seq);

const bays = new Set(manifest.streams.map((s) => s.id));
for (const r of recs) if (r.rec.type === "stream_added") bays.add(r.rec.stream);

// ---- state machine, replayed in arrival order --------------------------------------------
// Readings for ambiguous cases:
//   dupPour:   A = first-arrived copy wins   | B = last-arrived copy wins
//   removed:   A = removed bay keeps its count (frozen) | B = pours arriving after removal ignored
function makeState() {
  return { pours: new Map(), verdicts: new Map(), removed: new Map() };
}
function apply(state, r, reading) {
  const x = r.rec;
  if (x.type === "pour") {
    const prev = state.pours.get(x.id);
    if (reading.removed === "B" && state.removed.has(x.stream)) return;
    if (!prev || reading.dup === "B") state.pours.set(x.id, { ...x, seq: r.seq, arr: r.arr });
  } else if (x.type === "verdict") {
    const list = state.verdicts.get(x.pour) || [];
    list.push({ ...x, seq: r.seq, arr: r.arr });
    state.verdicts.set(x.pour, list);
  } else if (x.type === "stream_removed") state.removed.set(x.stream, r.arr);
  else if (x.type === "stream_added") state.removed.delete(x.stream);
}
function effective(vs) {
  if (!vs || !vs.length) return null;
  return vs.reduce(
    (best, v) =>
      !best ||
      v.decided_at > best.decided_at ||
      (v.decided_at === best.decided_at && v.seq > best.seq)
        ? v
        : best,
    null,
  );
}
function tally(state) {
  const out = {};
  for (const b of bays)
    out[b] = {
      count: 0,
      counted: [],
      voided: [],
      relabeled: [],
      pending: [],
      shadow: [],
      bySize: { S: 0, M: 0, L: 0 },
    };
  for (const p of state.pours.values()) {
    const o =
      out[p.stream] ||
      (out[p.stream] = {
        count: 0,
        counted: [],
        voided: [],
        relabeled: [],
        pending: [],
        shadow: [],
        bySize: { S: 0, M: 0, L: 0 },
        unknownBay: true,
      });
    if (p.model !== PRIMARY) {
      o.shadow.push(p.id);
      continue;
    }
    const v = effective(state.verdicts.get(p.id));
    if (v && v.status === "void") {
      o.voided.push(p.id);
      continue;
    }
    let size = p.size;
    if (v && v.status === "relabel") {
      size = v.size;
      o.relabeled.push(p.id);
    }
    if (!v) o.pending.push(p.id);
    o.count++;
    o.counted.push(p.id);
    o.bySize[size] = (o.bySize[size] || 0) + 1;
  }
  return out;
}

function replay(reading) {
  const state = makeState();
  const timeline = [];
  let last = Object.fromEntries([...bays].map((b) => [b, 0]));
  for (const r of recs) {
    apply(state, r, reading);
    const t = tally(state);
    for (const [b, o] of Object.entries(t)) {
      if ((last[b] ?? 0) !== o.count) {
        timeline.push({
          arr: r.arr,
          seq: r.seq,
          bay: b,
          count: o.count,
          from: last[b] ?? 0,
          cause: `${r.rec.type} ${r.rec.id ?? r.rec.pour ?? r.rec.stream}${r.rec.status ? " " + r.rec.status : ""}`,
        });
        last[b] = o.count;
      }
    }
  }
  return { final: tally(state), timeline, state };
}

const A = replay({ dup: "A", removed: "A" });
const B = replay({ dup: "B", removed: "B" });

// ---- ambiguities ------------------------------------------------------------------------
const ambiguities = [];
const poursById = {};
for (const r of recs) if (r.rec.type === "pour") (poursById[r.rec.id] ||= []).push(r);
for (const [id, ps] of Object.entries(poursById))
  if (ps.length > 1) {
    const distinct = new Set(ps.map((p) => JSON.stringify(p.rec))).size;
    ambiguities.push({
      kind:
        distinct > 1 ? "duplicate pour id, conflicting content" : "duplicate pour id, identical",
      id,
      seqs: ps.map((p) => p.seq),
      readings: "A=first copy wins, B=last copy wins",
    });
  }
const verdictPours = new Set(recs.filter((r) => r.rec.type === "verdict").map((r) => r.rec.pour));
for (const id of verdictPours)
  if (!poursById[id])
    ambiguities.push({
      kind: "verdict for a pour that never appears",
      id,
      seqs: recs.filter((r) => r.rec.type === "verdict" && r.rec.pour === id).map((r) => r.seq),
      readings: "both: ignored (no pour, no cup)",
    });
for (const r of recs.filter((r) => r.rec.type === "verdict")) {
  const p = poursById[r.rec.pour];
  if (p && r.seq < p[0].seq)
    ambiguities.push({
      kind: "verdict arrives before its pour",
      id: r.rec.pour,
      seqs: [r.seq, p[0].seq],
      readings: "both: verdict held and applied when the pour arrives",
    });
}
for (const r of recs.filter((r) => r.rec.type === "pour" && !bays.has(r.rec.stream)))
  ambiguities.push({
    kind: "pour for unknown stream",
    id: r.rec.id,
    seqs: [r.seq],
    readings: "counted under its own stream id (flag)",
  });
for (const sid of Object.keys(A.final)) {
  for (const id of [...A.final[sid].counted]) {
    const p = A.state.pours.get(id);
    const added = recs.find((r) => r.rec.type === "stream_added" && r.rec.stream === sid);
    const segs =
      (manifest.streams.find((s) => s.id === sid) || added?.rec.manifest || {}).segments || [];
    const covered = (t) => segs.some((g) => t >= g.site_t && t <= g.site_t + g.duration);
    if (!covered(p.t_start) && !covered(p.t_end))
      ambiguities.push({
        kind: "counted pour lies entirely in a footage gap (no video of it)",
        id,
        seqs: [p.seq],
        readings: "both: counted (rules depend only on model + verdict); worth a note",
      });
  }
}
for (const [id, vs] of A.state.verdicts) {
  if (vs.length < 2) continue;
  const byArr = vs[vs.length - 1],
    eff = effective(vs);
  if (byArr !== eff)
    ambiguities.push({
      kind: "last-arriving verdict is not the effective one (ordering trap)",
      id,
      seqs: vs.map((v) => v.seq),
      readings: `effective=${eff.status}@${eff.decided_at} (seq ${eff.seq}); naive last-arrival would give ${byArr.status}`,
    });
  const ds = vs.map((v) => v.decided_at);
  if (new Set(ds).size !== ds.length)
    ambiguities.push({
      kind: "equal decided_at",
      id,
      seqs: vs.map((v) => v.seq),
      readings: "tie broken by higher seq",
    });
}
const differs = Object.keys(A.final).filter((b) => A.final[b].count !== (B.final[b]?.count ?? 0));

// Naive counters QA should make sure the wall is NOT: last-arrival verdict wins; shadow counted.
function naive(kind) {
  const out = {};
  for (const b of Object.keys(A.final)) out[b] = 0;
  for (const p of A.state.pours.values()) {
    if (kind !== "shadowCounted" && p.model !== PRIMARY) continue;
    const vs = A.state.verdicts.get(p.id) || [];
    const v = kind === "lastArrival" ? vs[vs.length - 1] : effective(vs);
    if (v && v.status === "void") continue;
    out[p.stream] = (out[p.stream] || 0) + 1;
  }
  return out;
}

// ---- output -----------------------------------------------------------------------------
const strip = (f) => Object.fromEntries(Object.entries(f).map(([b, o]) => [b, o]));
const truth = {
  recording: R.name,
  primaryModel: PRIMARY,
  primaryFrom: args.primary ? "--primary" : fromDefaults ? "manifest.defaults" : "fallback v1",
  rules: [
    "cup <=> pour.model is primary AND effective verdict != void",
    "effective verdict = greatest decided_at, ties -> higher seq",
    "duplicate pour ids counted once",
    "relabel keeps the cup, changes its size",
    "malformed pour/verdict records dropped",
  ],
  final: Object.fromEntries(Object.entries(A.final).map(([b, o]) => [b, o.count])),
  total: Object.values(A.final).reduce((n, o) => n + o.count, 0),
  bays: strip(A.final),
  timeline: A.timeline,
  readingB: differs.length
    ? {
        note: "dup = last copy wins; pours after stream_removed ignored",
        final: Object.fromEntries(Object.entries(B.final).map(([b, o]) => [b, o.count])),
        timeline: B.timeline,
        differsOn: differs,
      }
    : { note: "readings A and B agree on every bay" },
  naive: { lastArrivalVerdictWins: naive("lastArrival"), shadowCounted: naive("shadowCounted") },
  ambiguities,
  dropped,
};
fs.mkdirSync(outDir, { recursive: true });
const outFile = path.join(outDir, `${R.name}-truth.json`);
fs.writeFileSync(outFile, JSON.stringify(truth, null, 1));

// --at <t>: expected counts at a site time (what a wall that has received every record with arr <= t shows)
function countsAt(t) {
  const c = Object.fromEntries(Object.keys(A.final).map((b) => [b, 0]));
  for (const ev of A.timeline) if (ev.arr <= t) c[ev.bay] = ev.count;
  return c;
}
console.log(
  `ground truth ${R.name} (primary=${PRIMARY}) -> ${path.relative(process.cwd(), outFile)}`,
);
console.log("bay        count  counted voided relabel pending shadow  S/M/L");
for (const [b, o] of Object.entries(A.final))
  console.log(
    `${b.padEnd(10)} ${String(o.count).padStart(5)}  ${String(o.counted.length).padStart(7)} ${String(o.voided.length).padStart(6)} ${String(o.relabeled.length).padStart(7)} ${String(o.pending.length).padStart(7)} ${String(o.shadow.length).padStart(6)}  ${o.bySize.S}/${o.bySize.M}/${o.bySize.L}`,
  );
console.log(
  `total ${truth.total}; readings A/B ${differs.length ? "DIFFER on " + differs.join(",") : "agree"}`,
);
console.log(
  `naive last-arrival: ${JSON.stringify(truth.naive.lastArrivalVerdictWins)}  naive shadow-counted: ${JSON.stringify(truth.naive.shadowCounted)}`,
);
console.log(
  `ambiguities: ${ambiguities.length ? "\n  " + ambiguities.map((a) => `${a.kind}: ${a.id} seqs ${a.seqs.join(",")} — ${a.readings}`).join("\n  ") : "none"}`,
);
console.log(`dropped (count-relevant): ${JSON.stringify(dropped)}`);
if (args.at != null && args.at !== true)
  console.log(`counts at site time ${args.at}: ${JSON.stringify(countsAt(Number(args.at)))}`);
