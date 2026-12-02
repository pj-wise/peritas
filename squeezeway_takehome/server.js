#!/usr/bin/env node
// Squeezeway mock site server. No dependencies.
//
//   node server.js --data data/train_01 [--app ../apps/floor] [--port 8765] [--t0 <epoch ms>]
//
// --t0 resumes a session: a restarted server keeps the same site clock.
//
// GET /manifest          site manifest + t0_ms (site clock zero = server start)
// GET /streams/<file>    video files, with Range support (needed for seeking)
// GET /events            SSE replay of the recorded site events at wall-clock speed.
//                        Honours Last-Event-ID / ?since=<seq>. Drops every client
//                        periodically (faults.json: disconnect_every).
// GET /app/...           static files from --app (the candidate's build)
//
// Cameras are live: a camera file is served only up to the frame whose site time has
// come; a request that reaches past that point waits for the footage to happen.
//
// Faults (faults.json) are part of the recording: a stream that is unavailable
// for the first N seconds, streams added/removed while the wall is open.

const http = require("http");
const fs = require("fs");
const path = require("path");

const args = Object.fromEntries(process.argv.slice(2).reduce((acc, a, i, arr) => {
  if (a.startsWith("--")) acc.push([a.slice(2), arr[i + 1] && !arr[i + 1].startsWith("--") ? arr[i + 1] : true]);
  return acc;
}, []));
const DATA = path.resolve(args.data || "data/train_01");
const APP = args.app ? path.resolve(args.app) : null;
const PORT = parseInt(args.port || "8765", 10);
const QUIET = !!args.quiet;

const manifest = JSON.parse(fs.readFileSync(path.join(DATA, "manifest.json"), "utf8"));
const faults = JSON.parse(fs.readFileSync(path.join(DATA, "faults.json"), "utf8"));
const records = fs.readFileSync(path.join(DATA, "events.jsonl"), "utf8").split("\n").filter(Boolean).map((line) => {
  const tab = line.indexOf("\t");
  const head = JSON.parse(line.slice(0, tab));
  return { seq: head.seq, arr: head.arr, data: line.slice(tab + 1) };
});
const T0 = args.t0 ? parseInt(args.t0, 10) : Date.now();
const uptime = () => (Date.now() - T0) / 1000;
const log = (...a) => { if (!QUIET) console.error(`[${uptime().toFixed(1).padStart(6)}]`, ...a); };

const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".json": "application/json",
  ".webm": "video/webm", ".mp4": "video/mp4", ".png": "image/png", ".svg": "image/svg+xml", ".ico": "image/x-icon", ".map": "application/json", ".woff2": "font/woff2" };

function currentManifest() {
  const now = uptime();
  const streams = manifest.streams.filter((s) => !(faults.removed && faults.removed[s.id] != null && now >= faults.removed[s.id]));
  for (const [id, a] of Object.entries(faults.added || {})) if (now >= a.at) streams.push(a.manifest);
  return { ...manifest, t0_ms: T0, server_time_ms: Date.now(), streams };
}

// ---- live cameras ------------------------------------------------------------
// Index each WebM by frame: the byte where each frame ends and its file time. Bytes
// before the first cluster (header) and after the last (cues) are always available.
function vint(buf, pos, keepMarker) {
  const b = buf[pos]; let len = 1, mask = 0x80;
  while (len <= 8 && !(b & mask)) { len++; mask >>= 1; }
  let v = keepMarker ? b : b & (mask - 1);
  for (let i = 1; i < len; i++) v = v * 256 + buf[pos + i];
  return { v: !keepMarker && v === Math.pow(2, 7 * len) - 1 ? -1 : v, len };
}
function uint(buf, pos, n) { let x = 0; for (let k = 0; k < n; k++) x = x * 256 + buf[pos + k]; return x; }
function frameIndex(file) {
  const buf = fs.readFileSync(file);
  const h = vint(buf, 0, true), hs = vint(buf, h.len); let pos = h.len + hs.len + hs.v;
  const sg = vint(buf, pos, true), ss = vint(buf, pos + sg.len); pos += sg.len + ss.len;
  let scale = 1e6, first = null, last = null; const ends = [], times = [];
  while (pos < buf.length) {
    const id = vint(buf, pos, true), sz = vint(buf, pos + id.len), body = pos + id.len + sz.len;
    if (sz.v < 0) break;
    for (let p = body; (id.v === 0x1549a966 || id.v === 0x1f43b675) && p < body + sz.v;) {   // Info, Cluster
      const ci = vint(buf, p, true), cs = vint(buf, p + ci.len), cb = p + ci.len + cs.len;
      if (id.v === 0x1549a966 && ci.v === 0x2ad7b1) scale = uint(buf, cb, cs.v);
      if (ci.v === 0xe7) var clusterTc = uint(buf, cb, cs.v);
      if (ci.v === 0xa3 || ci.v === 0xa0) {   // SimpleBlock, or BlockGroup holding a Block
        let bb = cb; if (ci.v === 0xa0) { const bi = vint(buf, cb, true), bs = vint(buf, cb + bi.len); bb = cb + bi.len + bs.len; }
        const tr = vint(buf, bb), rel = buf.readInt16BE(bb + tr.len);
        ends.push(cb + cs.v); times.push((clusterTc + rel) * scale / 1e9);
      }
      p = cb + cs.v;
    }
    if (id.v === 0x1f43b675) { if (first == null) first = pos; last = body + sz.v; }
    pos = body + sz.v;
  }
  return { first, last, ends, times };
}
const frameIndexes = {};
function segmentsOf(id) {
  const s = manifest.streams.find((x) => x.id === id) || (faults.added && faults.added[id] && faults.added[id].manifest);
  return s ? s.segments : null;
}
function availableBytes(id, file) {   // the byte up to which this camera's footage exists now
  const idx = frameIndexes[file] || (frameIndexes[file] = frameIndex(file));
  const segs = segmentsOf(id), now = uptime();
  if (!segs || idx.first == null) return Infinity;
  let edge = -1;   // file time of the newest footage
  for (const g of segs) if (now >= g.site_t) edge = Math.max(edge, g.file_t + Math.min(g.duration, now - g.site_t));
  let lo = 0, hi = idx.times.length;   // frames are in file order with rising times
  while (lo < hi) { const m = (lo + hi) >> 1; if (idx.times[m] <= edge) lo = m + 1; else hi = m; }
  return lo === 0 ? idx.first : lo >= idx.times.length ? Infinity : idx.ends[lo - 1];
}

// Pump [start, end] of a file to the response: never past the camera's live edge, and
// no faster than bps when the camera's uplink is slow.
function pump(res, file, start, end, live, bps) {
  let pos = start, fd = null, closed = false, timer = null;
  const CHUNK = 16384, buf = Buffer.alloc(CHUNK);
  res.on("close", () => { closed = true; clearTimeout(timer); if (fd != null) fs.close(fd, () => {}); fd = null; });
  const step = () => {
    if (closed) return;
    if (pos > end) { res.end(); if (fd != null) fs.close(fd, () => {}); fd = null; return; }
    let limit = end + 1;
    if (live && pos < live.last) limit = Math.min(limit, availableBytes(live.id, file));
    const n = Math.min(CHUNK, limit - pos);
    if (n <= 0) { timer = setTimeout(step, 40); return; }
    fs.read(fd, buf, 0, n, pos, (err, got) => {
      if (closed) return;
      if (err || !got) { res.destroy(); return; }
      pos += got;
      const more = res.write(Buffer.from(buf.subarray(0, got)));
      const next = () => { timer = setTimeout(step, bps ? (got / bps) * 1000 : 0); };
      more ? next() : res.once("drain", next);
    });
  };
  fs.open(file, "r", (err, f) => { if (err) return res.destroy(); fd = f; step(); });
}

function sendFile(req, res, file, mime, bps, liveId) {
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) { res.writeHead(404, { "Access-Control-Allow-Origin": "*" }); return res.end("not found"); }
    const range = req.headers.range;
    const headers = { "Content-Type": mime, "Accept-Ranges": "bytes", "Access-Control-Allow-Origin": "*", "Cache-Control": "no-store" };
    if (range) {
      const m = /bytes=(\d*)-(\d*)/.exec(range);
      let start = m[1] ? parseInt(m[1], 10) : 0;
      let end = m[2] ? parseInt(m[2], 10) : st.size - 1;
      if (!m[1] && m[2]) { start = st.size - parseInt(m[2], 10); end = st.size - 1; }
      if (start >= st.size || end >= st.size || start > end) { res.writeHead(416, { "Content-Range": `bytes */${st.size}` }); return res.end(); }
      res.writeHead(206, { ...headers, "Content-Range": `bytes ${start}-${end}/${st.size}`, "Content-Length": end - start + 1 });
      sendRange(res, file, start, end, bps, liveId);
    } else {
      res.writeHead(200, { ...headers, "Content-Length": st.size });
      sendRange(res, file, 0, st.size - 1, bps, liveId);
    }
  });
}

function sendRange(res, file, start, end, bps, liveId) {
  if (!bps && !liveId) return fs.createReadStream(file, { start, end, highWaterMark: 16384 }).pipe(res);
  let live = null;
  if (liveId) { const idx = frameIndexes[file] || (frameIndexes[file] = frameIndex(file)); if (idx.first != null) live = { id: liveId, first: idx.first, last: idx.last }; }
  pump(res, file, start, end, live, bps);
}

// ---- SSE -------------------------------------------------------------------
const clients = new Set();
function sse(req, res, url) {
  const sinceHeader = req.headers["last-event-id"];
  const sinceQuery = url.searchParams.get("since");
  const since = sinceHeader != null ? parseInt(sinceHeader, 10) : (sinceQuery != null ? parseInt(sinceQuery, 10) : null);
  const now = uptime();
  let cursor;
  if (since != null && !Number.isNaN(since)) {
    cursor = records.findIndex((r) => r.seq > since);
    if (cursor < 0) cursor = records.length;
  } else {
    cursor = records.findIndex((r) => r.arr > now);   // live only: no backlog
    if (cursor < 0) cursor = records.length;
  }
  res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store", Connection: "keep-alive", "Access-Control-Allow-Origin": "*" });
  res.write("retry: 500\n\n");
  const client = { res, cursor, connectedAt: now };
  clients.add(client);
  log(`sse connect since=${since} cursor=${cursor} clients=${clients.size}`);
  req.on("close", () => { clients.delete(client); });
}
setInterval(() => {
  const now = uptime();
  for (const c of clients) {
    if (faults.disconnect_every && now - c.connectedAt >= faults.disconnect_every) {
      log("sse: dropping client (planned disconnect)");
      c.res.end(); clients.delete(c); continue;
    }
    let out = "";
    while (c.cursor < records.length && records[c.cursor].arr <= now) {
      const r = records[c.cursor++];
      out += `id: ${r.seq}\ndata: ${r.data}\n\n`;
    }
    if (out) c.res.write(out);
  }
}, 25);

// ---- HTTP ------------------------------------------------------------------
const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  const p = url.pathname;
  if (req.method === "OPTIONS") { res.writeHead(204, { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*" }); return res.end(); }
  if (p === "/manifest") {
    res.writeHead(200, { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*", "Cache-Control": "no-store" });
    return res.end(JSON.stringify(currentManifest()));
  }
  if (p === "/events") return sse(req, res, url);
  if (p.startsWith("/streams/")) {
    const name = path.basename(p);
    const id = name.replace(/\.\w+$/, "");
    const until = faults.unavailable_until && faults.unavailable_until[id];
    if (until != null && uptime() < until) {
      log(`503 ${name} (unavailable until ${until}s)`);
      res.writeHead(503, { "Retry-After": "2", "Access-Control-Allow-Origin": "*" }); return res.end("stream not ready");
    }
    const bps = faults.throttle_bps && faults.throttle_bps[id];
    if (bps) console.error(`[${uptime().toFixed(1)}] ${name} paced at ${bps} B/s`);   // always logged: proves the fault was live
    return sendFile(req, res, path.join(DATA, "streams", name), MIME[path.extname(name)] || "application/octet-stream", bps, id);
  }
  if (p === "/" || p === "/app") { res.writeHead(302, { Location: "/app/" }); return res.end(); }
  if (p.startsWith("/app/") && APP) {
    let rel = decodeURIComponent(p.slice(5)) || "index.html";
    if (rel.endsWith("/")) rel += "index.html";
    const file = path.join(APP, rel);
    if (!file.startsWith(APP)) { res.writeHead(403); return res.end(); }
    return fs.stat(file, (err, st) => {
      if (!err && st.isDirectory()) return sendFile(req, res, path.join(file, "index.html"), MIME[".html"]);
      if (err && !path.extname(rel)) return sendFile(req, res, path.join(APP, rel + ".html"), MIME[".html"]);
      sendFile(req, res, file, MIME[path.extname(file)] || "application/octet-stream");
    });
  }
  res.writeHead(404, { "Access-Control-Allow-Origin": "*" }); res.end("not found");
});
server.listen(PORT, () => {
  console.error(`squeezeway site server: data=${DATA} app=${APP || "-"} port=${PORT} records=${records.length} t0=${T0}`);
});
