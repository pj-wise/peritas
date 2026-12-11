#!/usr/bin/env node
// Visual check of the wall's overlay geometry: imports wall/src/lib/overlay/geometry.ts directly
// (node type stripping), takes the primary det for <bay>@<site t>, extracts that frame with ffmpeg
// and draws the boxes exactly as the overlay would (clamped, clipped below the stamp keep-out).
//   node tools/overlay-check.mjs --data data/train_01 [--primary v1] bay1@11.267 bay4@38.267 ...
// Writes tools/out/frames/<recording>-<bay>-t<t>-overlay.png. Green = cup, cyan = hand, red line = keep-out.
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { parseArgs, requireData, loadRecording } from "./lib/recording.mjs";
import { mapBox, belowStrip, stripKeepOutPx } from "../wall/src/lib/overlay/geometry.ts";

const args = parseArgs();
const dir = requireData(args);
const R = loadRecording(dir);
const primary = args.primary && args.primary !== true ? String(args.primary) : "v1";
const outDir = path.join(path.dirname(new URL(import.meta.url).pathname), "out", "frames");
fs.mkdirSync(outDir, { recursive: true });
const targets = process.argv.slice(2).filter((a) => a.includes("@"));
const colours = { cup: "0x3dff5a", hand: "0x38c8ff" };

for (const tgt of targets) {
  const [bay, tStr] = tgt.split("@");
  const T = Number(tStr);
  const stream = R.manifest.streams.find((s) => s.id === bay);
  if (!stream) {
    console.warn("no stream", bay);
    continue;
  }
  const dets = R.lines
    .map((l) => l.rec)
    .filter(
      (r) =>
        r && r.type === "det" && r.stream === bay && r.model === primary && Array.isArray(r.boxes),
    );
  const det = dets.reduce(
    (best, d) => (!best || Math.abs(d.t - T) < Math.abs(best.t - T) ? d : best),
    null,
  );
  const seg = stream.segments.find((s) => det.t >= s.site_t && det.t < s.site_t + s.duration);
  const fileT = seg.file_t + (det.t - seg.site_t);
  const frame = { width: stream.width, height: stream.height };
  const keepOut = stripKeepOutPx(frame.height);
  const filters = [`drawbox=x=0:y=${Math.round(keepOut)}:w=iw:h=1:color=red@0.8:t=fill`];
  const log = [];
  for (const b of det.boxes) {
    const raw = mapBox(b.bbox, R.manifest.model_input, frame);
    const r = raw && belowStrip(raw, keepOut);
    log.push({
      cls: b.cls,
      bbox: b.bbox,
      frame: raw && Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, +v.toFixed(1)])),
      clippedTop: r && raw && r.y1 !== raw.y1,
    });
    if (!r) continue;
    filters.push(
      `drawbox=x=${r.x1.toFixed(1)}:y=${r.y1.toFixed(1)}:w=${(r.x2 - r.x1).toFixed(1)}:h=${(r.y2 - r.y1).toFixed(1)}:color=${colours[b.cls] ?? "gray"}:t=2`,
    );
  }
  const src = path.join(dir, "streams", path.basename(stream.url));
  const out = path.join(outDir, `${R.name}-${bay}-t${det.t}-overlay.png`);
  // accurate seek: -ss after -i decodes to the exact frame
  execFileSync("ffmpeg", [
    "-v",
    "error",
    "-y",
    "-i",
    src,
    "-ss",
    fileT.toFixed(4),
    "-frames:v",
    "1",
    "-vf",
    filters.join(","),
    out,
  ]);
  console.log(out, JSON.stringify({ t: det.t, fileT: +fileT.toFixed(3), keepOut, boxes: log }));
}
