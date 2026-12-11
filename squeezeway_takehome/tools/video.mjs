#!/usr/bin/env node
// Video recon: codec, fps, keyframe interval, Cues, bitrate vs throttle, one frame per bay + stamp decode.
//   node tools/video.mjs --data <recording dir> [--out tools/out]
// Needs ffprobe/ffmpeg on PATH. Writes <out>/<recording>-video.json and <out>/frames/<recording>-<id>-*.png
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { parseArgs, requireData, loadRecording, letterbox, stats } from "./lib/recording.mjs";
import { decodeRGB } from "./stamp.mjs";

const args = parseArgs();
const dir = requireData(args);
const outDir = path.resolve(
  args.out && args.out !== true
    ? String(args.out)
    : path.join(path.dirname(new URL(import.meta.url).pathname), "out"),
);
const R = loadRecording(dir);
const { manifest, faults } = R;
fs.mkdirSync(path.join(outDir, "frames"), { recursive: true });
const run = (cmd, a, opts = {}) => execFileSync(cmd, a, { maxBuffer: 256 << 20, ...opts });

// Top-level EBML scan for Cues / SeekHead and where they sit relative to the clusters.
function ebmlLayout(file) {
  const buf = fs.readFileSync(file);
  const vint = (pos, keep) => {
    const b = buf[pos];
    let len = 1,
      mask = 0x80;
    while (len <= 8 && !(b & mask)) {
      len++;
      mask >>= 1;
    }
    let v = keep ? b : b & (mask - 1);
    for (let i = 1; i < len; i++) v = v * 256 + buf[pos + i];
    return { v: !keep && v === 2 ** (7 * len) - 1 ? -1 : v, len };
  };
  const names = {
    0x114d9b74: "SeekHead",
    0x1549a966: "Info",
    0x1654ae6b: "Tracks",
    0x1f43b675: "Cluster",
    0x1c53bb6b: "Cues",
    0x1254c367: "Tags",
    0xec: "Void",
  };
  let pos = 0;
  const h = vint(0, true),
    hs = vint(h.len);
  pos = h.len + hs.len + hs.v;
  const sg = vint(pos, true),
    ss = vint(pos + sg.len);
  pos += sg.len + ss.len;
  const seg = { unknownSize: ss.v < 0 };
  const els = [];
  while (pos < buf.length) {
    const id = vint(pos, true),
      sz = vint(pos + id.len);
    if (sz.v < 0) {
      els.push({ name: names[id.v] || id.v.toString(16), pos, size: "unknown" });
      break;
    }
    els.push({ name: names[id.v] || id.v.toString(16), pos, size: sz.v });
    pos += id.len + sz.len + sz.v;
  }
  const clusters = els.filter((e) => e.name === "Cluster");
  const cues = els.find((e) => e.name === "Cues");
  return {
    segmentUnknownSize: seg.unknownSize,
    order: [...new Set(els.map((e) => e.name))],
    clusters: clusters.length,
    cues: cues
      ? {
          pos: cues.pos,
          size: cues.size,
          where:
            clusters.length && cues.pos > clusters[clusters.length - 1].pos
              ? "end of file (after clusters)"
              : "before clusters",
        }
      : null,
    firstClusterAt: clusters[0]?.pos,
    fileSize: buf.length,
  };
}

const report = { recording: R.name, streams: [] };
const allStreams = [
  ...manifest.streams,
  ...Object.values(faults.added || {}).map((a) => a.manifest),
];
for (const s of allStreams) {
  const file = path.join(dir, "streams", path.basename(s.url));
  if (!fs.existsSync(file)) {
    report.streams.push({ id: s.id, missing: file });
    continue;
  }
  const size = fs.statSync(file).size;
  const probe = JSON.parse(
    run("ffprobe", [
      "-v",
      "error",
      "-show_entries",
      "format=duration,bit_rate,format_name:stream=codec_name,width,height,r_frame_rate,pix_fmt",
      "-of",
      "json",
      file,
    ]).toString(),
  );
  const pk = run("ffprobe", [
    "-v",
    "error",
    "-select_streams",
    "v",
    "-show_entries",
    "packet=pts_time,flags",
    "-of",
    "csv=p=0",
    file,
  ])
    .toString()
    .trim()
    .split("\n")
    .map((l) => l.split(","));
  const kts = pk.filter((p) => p[1].includes("K")).map((p) => Number(p[0]));
  const gaps = kts.slice(1).map((t, i) => t - kts[i]);
  const ptsGaps = pk.slice(1).map((p, i) => Number(p[0]) - Number(pk[i][0]));
  const duration = Number(probe.format.duration);
  const avgBps = size / duration;
  const thr = (faults.throttle_bps || {})[s.id];
  // one frame per bay: file time 5 s into the first segment (or its middle if shorter)
  const seg0 = s.segments[0];
  const ft = seg0.file_t + Math.min(5, seg0.duration / 2);
  const png = path.join(outDir, "frames", `${R.name}-${s.id}-file${ft}.png`);
  run("ffmpeg", ["-v", "error", "-y", "-ss", String(ft), "-i", file, "-frames:v", "1", png]);
  const raw = run("ffmpeg", ["-v", "error", "-i", png, "-f", "rawvideo", "-pix_fmt", "rgb24", "-"]);
  const st = probe.streams[0];
  const stamp = decodeRGB(raw, st.width, st.height);
  report.streams.push({
    id: s.id,
    file: path.basename(file),
    bytes: size,
    container: probe.format.format_name,
    codec: st.codec_name,
    pix_fmt: st.pix_fmt,
    size: `${st.width}x${st.height}`,
    manifestSize: `${s.width}x${s.height}`,
    sizeMatchesManifest: st.width === s.width && st.height === s.height,
    fps: st.r_frame_rate,
    manifestFps: s.fps,
    packets: pk.length,
    frameInterval: stats(ptsGaps),
    duration,
    segmentsTotal: s.segments.reduce((n, g) => n + g.duration, 0),
    keyframes: kts.length,
    keyframeInterval: stats(gaps),
    avgBitrate_bps: Math.round(avgBps * 8),
    avgBytesPerSec: Math.round(avgBps),
    throttle_Bps: thr ?? null,
    canKeepUp: thr ? thr >= avgBps : null,
    fallsBehindPerMin_s: thr && thr < avgBps ? Math.round(((60 * avgBps) / thr - 60) * 10) / 10 : 0,
    ebml: ebmlLayout(file),
    frame: path.relative(process.cwd(), png),
    stamp: { ...stamp, expectedFrame: Math.round(ft * s.fps) },
  });
}
fs.writeFileSync(path.join(outDir, `${R.name}-video.json`), JSON.stringify(report, null, 1));
for (const v of report.streams) {
  if (v.missing) {
    console.log(`${v.id}: MISSING ${v.missing}`);
    continue;
  }
  console.log(
    `${v.id}: ${v.codec} ${v.size}${v.sizeMatchesManifest ? "" : " (manifest " + v.manifestSize + "!)"} ${v.fps} (manifest ${v.manifestFps}) dur ${v.duration}s (segments ${v.segmentsTotal}s) ${v.bytes} B, avg ${(v.avgBitrate_bps / 1000).toFixed(0)} kbit/s = ${v.avgBytesPerSec} B/s; keyframes ${v.keyframes} every ${v.keyframeInterval.median}s (max ${v.keyframeInterval.max}); cues ${v.ebml.cues ? v.ebml.cues.where : "ABSENT"}; segment size ${v.ebml.segmentUnknownSize ? "unknown(live)" : "known"}; throttle ${v.throttle_Bps ?? "-"}${v.throttle_Bps ? (v.canKeepUp ? " keeps up" : ` CANNOT keep up, +${v.fallsBehindPerMin_s}s/min`) : ""}`,
  );
  console.log(
    `   stamp: strip ${v.stamp.stripHeight}px (${(v.stamp.stripFraction * 100).toFixed(1)}% of height), ${v.stamp.nCells} cells of ${v.stamp.cellW}px, idx ${v.stamp.streamIndex} frame ${v.stamp.frame} (expected ${v.stamp.expectedFrame}) parityOK ${v.stamp.parityEven} copiesAgree ${v.stamp.copiesAgree} -> ${v.frame}`,
  );
}
