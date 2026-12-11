#!/usr/bin/env node
// Decode the pink-edged frame-stamp strip from a frame image (PNG/JPG; needs ffmpeg/ffprobe on PATH).
//   node tools/stamp.mjs <image> [<image>...]          -> one JSON line per image
// Inferred layout (from train_01, verify on new recordings): the strip is pink rows, one row of
// black/white cells, pink rows. Cells are equal width; the bit pattern repeats twice across the width.
// Per copy (26 cells in train_01): [1 0 1 start] [6-bit stream index] [16-bit file frame number] [parity].
// The decoder does not assume the cell count: it measures the narrowest run as the cell width.
import { execFileSync } from "node:child_process";

export function decodeRGB(buf, W, H) {
  const px = (x, y) => {
    const i = (y * W + x) * 3;
    return [buf[i], buf[i + 1], buf[i + 2]];
  };
  const isPink = ([r, g, b]) => r > 180 && g < 90 && b > 80;
  const rowPink = (y) => {
    let n = 0;
    for (let x = 0; x < W; x++) if (isPink(px(x, y))) n++;
    return n / W > 0.95;
  };
  let y = 0;
  const top = [];
  while (y < H && rowPink(y)) top.push(y++);
  const bitTop = y;
  while (y < H && !rowPink(y)) y++;
  const bitBottom = y - 1;
  while (y < H && rowPink(y)) y++;
  const stripHeight = y; // rows 0..y-1
  if (!top.length || bitBottom < bitTop || stripHeight === bitTop)
    return { ok: false, why: "no pink strip at top" };
  const mid = Math.floor((bitTop + bitBottom) / 2);
  const runs = [];
  let cur = null;
  for (let x = 0; x < W; x++) {
    const [r, g, b] = px(x, mid);
    const c = (r + g + b) / 3 > 127 ? 1 : 0;
    if (!cur || cur.c !== c) {
      cur = { c, x, n: 0 };
      runs.push(cur);
    }
    cur.n++;
  }
  // Cell width: narrowest interior run, refined over all interior runs (runs are whole cells, +-1 px).
  const inner = runs.slice(1, -1);
  const c0 = Math.min(...inner.map((r) => r.n));
  const cellW = inner.length
    ? inner.reduce((s, r) => s + r.n, 0) /
      inner.reduce((s, r) => s + Math.max(1, Math.round(r.n / c0)), 0)
    : W;
  const nCells = Math.floor(W / cellW + 0.25);
  const bits = [];
  for (let i = 0; i < nCells; i++) {
    const [r, g, b] = px(Math.floor((i + 0.5) * cellW), mid);
    bits.push((r + g + b) / 3 > 127 ? 1 : 0);
  }
  // The code tiles across the width; find its period as the shortest p where bits repeat.
  let half = nCells;
  // (needs a full second copy, so a short coincidental tail does not count)
  for (let p = 8; p * 2 <= nCells; p++)
    if (bits.slice(p).every((x, i) => x === bits[i])) {
      half = p;
      break;
    }
  const a = bits.slice(0, Math.min(half, 26) === 26 ? 26 : half),
    b2 = bits.slice(half);
  const copiesAgree = half < nCells;
  const val = (arr) => arr.reduce((v, x) => v * 2 + x, 0);
  const out = {
    ok: true,
    stripHeight,
    stripFraction: +(stripHeight / H).toFixed(4),
    pinkTop: top.length,
    bitRows: [bitTop, bitBottom],
    pinkBottom: stripHeight - 1 - bitBottom,
    nCells,
    cellW: +cellW.toFixed(2),
    bits: a.join(""),
    allBits: bits.join(""),
    period: half,
    copiesAgree,
  };
  if (a.length >= 26) {
    const ones = a.slice(3, 25).reduce((s, x) => s + x, 0);
    Object.assign(out, {
      start: a.slice(0, 3).join(""),
      streamIndex: val(a.slice(3, 9)),
      frame: val(a.slice(9, 25)),
      parity: a[25],
      parityEven: (ones + a[25]) % 2 === 0,
    });
  }
  return out;
}

function decodeFile(file) {
  const [W, H] = execFileSync("ffprobe", [
    "-v",
    "error",
    "-select_streams",
    "v",
    "-show_entries",
    "stream=width,height",
    "-of",
    "csv=p=0",
    file,
  ])
    .toString()
    .trim()
    .split(",")
    .map(Number);
  const buf = execFileSync(
    "ffmpeg",
    ["-v", "error", "-i", file, "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"],
    { maxBuffer: 64 << 20 },
  );
  return { file, W, H, ...decodeRGB(buf, W, H) };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  for (const f of process.argv.slice(2)) console.log(JSON.stringify(decodeFile(f)));
}
