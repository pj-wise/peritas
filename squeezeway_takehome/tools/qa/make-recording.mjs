// Generate synthetic hidden-style recordings from data/train_01 (never modified).
//   node tools/qa/make-recording.mjs renamed|nasty-events|churn [--src data/train_01] [--out tools/recordings]
// Keeps the `{"seq","arr"}\t<record>` format; seq is renumbered so it rises with arr.
import fs from "node:fs";
import path from "node:path";
const kind = process.argv[2];
const arg = (k, d) => {
  const i = process.argv.indexOf("--" + k);
  return i > 0 ? process.argv[i + 1] : d;
};
const SRC = path.resolve(arg("src", "data/train_01")),
  OUT = path.resolve(arg("out", "tools/recordings"), kind);
const man = JSON.parse(fs.readFileSync(path.join(SRC, "manifest.json"), "utf8"));
const lines = fs
  .readFileSync(path.join(SRC, "events.jsonl"), "utf8")
  .split("\n")
  .filter(Boolean)
  .map((l) => {
    const tab = l.indexOf("\t");
    const h = JSON.parse(l.slice(0, tab));
    let rec = null;
    try {
      rec = JSON.parse(l.slice(tab + 1));
    } catch {}
    return { arr: h.arr, seq: h.seq, raw: l.slice(tab + 1), rec };
  });
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(path.join(OUT, "streams"), { recursive: true });
let faults = {
  disconnect_every: 25,
  unavailable_until: {},
  throttle_bps: {},
  added: {},
  removed: {},
};
let out = lines.map((l) => ({ ...l }));
const J = (r) => JSON.stringify(r);
const renameMap = {};
function renameAll(map) {
  Object.assign(renameMap, map);
  man.streams = man.streams.map((s) => ({
    ...s,
    id: map[s.id] ?? s.id,
    url: `/streams/${map[s.id] ?? s.id}.webm`,
  }));
  for (const l of out)
    if (l.rec) {
      const r = l.rec;
      if (r.stream && map[r.stream]) r.stream = map[r.stream];
      if (r.type === "pour" && typeof r.id === "string")
        for (const [a, b] of Object.entries(map)) r.id = r.id.replace(a + "-", b + "-");
      if (r.type === "verdict" && typeof r.pour === "string")
        for (const [a, b] of Object.entries(map)) r.pour = r.pour.replace(a + "-", b + "-");
      l.raw = J(r);
    }
}
function copyStreams() {
  const inv = Object.fromEntries(Object.entries(renameMap).map(([a, b]) => [b, a]));
  for (const s of man.streams)
    fs.copyFileSync(
      path.join(SRC, "streams", (inv[s.id] ?? s.id) + ".webm"),
      path.join(OUT, "streams", s.id + ".webm"),
    );
}
const add = (arr, rec) =>
  out.push({ arr: +arr.toFixed(3), raw: typeof rec === "string" ? rec : J(rec) });

if (kind === "renamed") {
  renameAll({
    bay1: "kiosk-a",
    bay2: "kiosk-b",
    bay3: "drive-thru",
    bay4: "Lane_04",
    bay5: "k5",
    bay6: "zz-last",
  });
  man.site = "other-site-7";
  faults.unavailable_until = { k5: 9 };
  copyStreams();
} else if (kind === "nasty-events") {
  renameAll({ bay1: "n1", bay2: "n2", bay3: "n3", bay4: "n4", bay5: "n5", bay6: "n6" });
  copyStreams();
  faults.disconnect_every = 19;
  // 1. out-of-order verdicts: the newer decision (void, decided 30) arrives first; an older ok (decided 20) arrives later and must NOT win.
  add(31.0, {
    type: "verdict",
    pour: "p-n1-001",
    status: "void",
    reason: "spill",
    decided_at: 30.0,
  });
  add(33.0, { type: "verdict", pour: "p-n1-001", status: "ok", decided_at: 20.0 });
  // 2. void -> relabel -> void flips on p-n2-001 (in decided order, arriving out of order)
  add(30.0, {
    type: "verdict",
    pour: "p-n2-001",
    status: "void",
    reason: "no cup",
    decided_at: 29.0,
  });
  add(34.0, { type: "verdict", pour: "p-n2-001", status: "relabel", size: "L", decided_at: 33.0 });
  add(36.0, {
    type: "verdict",
    pour: "p-n2-001",
    status: "void",
    reason: "spill",
    decided_at: 35.5,
  });
  add(37.0, { type: "verdict", pour: "p-n2-001", status: "ok", decided_at: 31.0 }); // older, late: must not resurrect
  // 3. relabel then late older void: stays a cup
  add(40.0, { type: "verdict", pour: "p-n4-002", status: "relabel", size: "S", decided_at: 39.0 });
  add(41.0, {
    type: "verdict",
    pour: "p-n4-002",
    status: "void",
    reason: "spill",
    decided_at: 38.0,
  });
  // 4. verdict before its pour: void for p-n5-008 arrives at 5 s (pour arrives much later)
  add(5.0, {
    type: "verdict",
    pour: "p-n5-008",
    status: "void",
    reason: "test pour",
    decided_at: 4.0,
  });
  // 5. verdict for an unknown pour
  add(12.0, { type: "verdict", pour: "p-ghost-999", status: "void", decided_at: 11.0 });
  add(12.1, { type: "verdict", pour: "p-n1-000", status: "ok", decided_at: 1.0 }); // older than its real void? real void decided later -> void stands
  // 6. duplicate pours (exact copy re-sent later) and a conflicting dup
  for (const l of lines)
    if (l.rec?.type === "pour" && ["p-bay3-006", "p-bay6-005"].includes(l.rec.id)) {
      const r = {
        ...l.rec,
        stream: renameMap[l.rec.stream],
        id: l.rec.id.replace(/bay(\d)/, "n$1"),
      };
      add(l.arr + 2.5, r);
      add(l.arr + 7, r);
    }
  // 7. extra shadow pours on other bays (must not count), incl. one with a primary-looking id
  for (let i = 0; i < 6; i++)
    add(15 + i * 9, {
      type: "pour",
      id: `p-n${1 + (i % 6)}-shadow-${i}`,
      stream: `n${1 + (i % 6)}`,
      model: "v2-shadow",
      t_start: 10 + i * 9,
      t_end: 13 + i * 9,
      size: "M",
    });
  // 8. malformed lines of many kinds
  const junk = [
    '{"type":"pour","id":"p-junk-1","stream":"n1","model":"v1","t_start":"NaN","t_end":"NaN","size":"M"}',
    '{"type":"pour","id":"p-junk-2","stream":"n2","model":"v1","t_start":-5,"t_end":-2,"size":"M"}',
    '{"type":"pour","id":"p-junk-3","stream":"n3","model":"v1","size":"M"}',
    '{"type":"pour","id":"p-junk-4","stream":"n4","model":"v1","t_start":1e308,"t_end":1e309,"size":"L"}',
    '{"type":"pour","id":12345,"stream":"n5","model":"v1","t_start":10,"t_end":12,"size":"M"}',
    '{"type":"pour","id":"p-junk-6","stream":"n6","model":"v1","t_start":10,"t_end":12,"size":"XXL"}',
    '{"type":"verdict","pour":"p-n3-000","status":"maybe","decided_at":50}',
    '{"type":"verdict","pour":"p-n3-001","status":"void","decided_at":"later"}',
    '{"type":"det","stream":"n1","model":"v1","frame_idx":1,"t":"NaN","boxes":[]}',
    '{"type":"det","stream":"n2","model":"v1","frame_idx":1,"t":-1,"boxes":[{"cls":"cup","conf":0.9,"track":1,"bbox":[0,0,10,10]}]}',
    '{"type":"det","stream":"n3","model":"v1","frame_idx":1,"t":20.5,"boxes":"lots"}',
    '{"type":"det","stream":"n4","model":"v1","frame_idx":1,"t":1e300,"boxes":[]}',
    '{"type":"det","stream":"n5","model":"v1","t":22.0,"boxes":[{"cls":"cup","conf":2,"track":"x","bbox":[1,2,3]}]}',
    "not json at all <html>",
    "",
    "[]",
    "null",
    '{"type":"telemetry","stream":"n1","cpu":0.5}',
    '{"type":"stream_removed"}',
    '{"type":"stream_added","stream":"n9"}',
    '{"type":"pour","id":"p-unknown-bay","stream":"nowhere","model":"v1","t_start":10,"t_end":12,"size":"S"}',
    '{"stream":"n1","t":3}',
    '{"type":"det","stream":"n6","model":"v1","frame_idx":1,"t":26.0,"boxes":[{"cls":"cup","conf":0.9,"track":1,"bbox":[NaN,0,10,10]}]}',
  ];
  junk.forEach((j, i) => add(8 + i * 3.1, j));
  // 9. det burst: 120 dets for n4 in one arr instant (a backlog flush) + several-second dropout on n5 (arr 50-56 removed)
  const n4dets = out.filter(
    (l) =>
      l.rec?.type === "det" &&
      l.rec.stream === "n4" &&
      l.rec.model === "v1" &&
      l.rec.t >= 60 &&
      l.rec.t < 64,
  );
  for (const l of n4dets) l.arr = 64.2;
  out = out.filter(
    (l) => !(l.rec?.type === "det" && l.rec.stream === "n5" && l.rec.t >= 50 && l.rec.t < 56),
  );
  // extra: 3 of the remaining n5 dets just after the dropout arrive in a burst too
} else if (kind === "churn") {
  renameAll({ bay1: "c1", bay2: "c2", bay3: "c3", bay4: "c4", bay5: "c5", bay6: "c6" });
  copyStreams();
  faults.disconnect_every = 7;
  faults.unavailable_until = { c3: 15 };
  faults.throttle_bps = { c6: 35000 };
  // c2 removed at 40 s; a new bay "late-1" (bay1 footage, site_t 0) added at 30 s
  faults.removed = { c2: 40 };
  const lateMan = {
    ...man.streams.find((s) => s.id === "c1"),
    id: "late-1",
    url: "/streams/late-1.webm",
  };
  faults.added = { "late-1": { at: 30, manifest: lateMan } };
  fs.copyFileSync(path.join(SRC, "streams", "bay1.webm"), path.join(OUT, "streams", "late-1.webm"));
  add(30.0, { type: "stream_added", stream: "late-1", manifest: lateMan });
  add(40.0, { type: "stream_removed", stream: "c2" });
  // c2 records after removal are dropped (camera gone); late-1 gets c1's records from 30 s on (copied, renamed)
  out = out.filter((l) => !(l.rec && l.rec.stream === "c2" && l.arr > 40));
  for (const l of lines)
    if (l.rec && l.rec.stream === "c1" && l.arr > 30.05) {
      const r = { ...l.rec, stream: "late-1" };
      if (r.type === "pour") r.id = r.id.replace("c1-", "late-1-");
      add(l.arr + 0.001, r);
    }
  for (const l of lines)
    if (l.rec?.type === "verdict" && l.rec.pour.startsWith("p-c1-") && l.arr > 30.05)
      add(l.arr + 0.002, { ...l.rec, pour: l.rec.pour.replace("c1-", "late-1-") });
} else {
  console.error("kind: renamed | nasty-events | churn");
  process.exit(2);
}

out.sort((a, b) => a.arr - b.arr || (a.seq ?? 1e9) - (b.seq ?? 1e9));
fs.writeFileSync(
  path.join(OUT, "events.jsonl"),
  out.map((l, i) => `{"seq": ${i + 1}, "arr": ${l.arr}}\t${l.raw}`).join("\n") + "\n",
);
fs.writeFileSync(path.join(OUT, "manifest.json"), JSON.stringify(man, null, 1));
fs.writeFileSync(path.join(OUT, "faults.json"), JSON.stringify(faults, null, 1));
console.log(
  `wrote ${OUT}: ${out.length} lines, bays ${man.streams.map((s) => s.id).join(",")}, faults ${JSON.stringify(faults).slice(0, 200)}`,
);
