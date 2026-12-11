// Load the built wall in Chromium and check what is on screen against ground truth.
//   node tools/qa/wallcheck.mjs --base http://localhost:8765 --truth tools/out/train_01-truth.json \
//        [--wait 8] [--samples 3] [--gap 3] [--w 1920 --h 1080] [--shot tools/qa/shots/name] [--scale 1]
// Per sample: every [data-bay][data-count] vs the truth timeline at the current site time,
// and every <video>'s burned-in stamp (decoded from the screenshot) vs siteNow - delay.
import { chromium } from "playwright";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { decodeRGB } from "../stamp.mjs";

const args = Object.fromEntries(
  process.argv
    .slice(2)
    .reduce((a, x, i, arr) => (x.startsWith("--") && a.push([x.slice(2), arr[i + 1]]), a), []),
);
const base = args.base ?? "http://localhost:8765";
const W = +(args.w ?? 1920),
  H = +(args.h ?? 1080),
  scale = +(args.scale ?? 1);
const truth = args.truth ? JSON.parse(fs.readFileSync(args.truth, "utf8")) : null;
const here = path.dirname(fileURLToPath(import.meta.url));
const tmp = path.join(here, "shots", `.tmp-${process.pid}.png`);
fs.mkdirSync(path.dirname(tmp), { recursive: true });

function expected(T) {
  if (!truth) return null;
  const out = Object.fromEntries(Object.keys(truth.final).map((b) => [b, 0]));
  for (const e of truth.timeline) if (e.arr <= T) out[e.bay] = e.count;
  return out;
}
function fileToSite(segs, ft) {
  for (const g of segs)
    if (g.file_t - 0.05 <= ft && ft < g.file_t + g.duration + 0.05) return g.site_t + ft - g.file_t;
  return null;
}

const browser = await chromium.launch({ args: ["--autoplay-policy=no-user-gesture-required"] });
const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: scale });
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
await page.goto(`${base}/app/`);
await page.waitForTimeout(+(args.wait ?? 8) * 1000);

let fails = 0;
for (let k = 0; k < +(args.samples ?? 3); k++) {
  const t1 = await page.evaluate(() => window.__wall.clock.siteNow());
  await page.screenshot({ path: tmp });
  const t2 = await page.evaluate(() => window.__wall.clock.siteNow());
  const info = await page.evaluate(() => {
    const st = window.__wall.store.getState();
    return {
      delay: window.__wall.clock.delay,
      counts: Object.fromEntries(
        [...document.querySelectorAll("[data-bay][data-count]")].map((e) => [
          e.dataset.bay,
          +e.dataset.count,
        ]),
      ),
      bays: Object.values(st.bays).map((b) => ({
        id: b.id,
        fps: b.fps,
        segments: b.segments,
        lifecycle: b.lifecycle,
      })),
      video: Object.fromEntries(Object.entries(st.video).map(([k, v]) => [k, v.state])),
      vids: [...document.querySelectorAll("video")].map((v) => {
        const r = v.getBoundingClientRect();
        const sec = v.closest("section");
        return {
          label: sec?.getAttribute("aria-label")?.replace(/^Bay /, ""),
          x: r.x,
          y: r.y,
          w: r.width,
          h: r.height,
          vis: getComputedStyle(v).visibility !== "hidden" && v.style.opacity !== "0",
        };
      }),
      stream: st.stream.status,
      malformed: st.stream.malformed,
    };
  });
  const siteNow = (t1 + t2) / 2,
    want = siteNow - info.delay;
  const exp = expected(siteNow - 0.3); // allow the record a moment to arrive and render
  const exp2 = expected(siteNow + 0.3);
  const rgb = execFileSync(
    "ffmpeg",
    ["-v", "error", "-i", tmp, "-f", "rawvideo", "-pix_fmt", "rgb24", "-"],
    { maxBuffer: 256 << 20 },
  );
  const PW = W * scale;
  console.log(
    `sample ${k}: siteNow ${siteNow.toFixed(2)} want ${want.toFixed(2)} (shot ${((t2 - t1) * 1000) | 0} ms) events=${info.stream} malformed=${info.malformed}`,
  );
  const offs = [];
  for (const b of info.bays) {
    const got = info.counts[b.id];
    const ok = exp ? got === exp[b.id] || got === exp2[b.id] : true;
    if (!ok) fails++;
    const v = info.vids.find((x) => x.label === b.id);
    let stamp = "-";
    if (v && v.w > 0 && b.lifecycle === "active") {
      const X = Math.round(v.x * scale),
        Y = Math.round(v.y * scale),
        VW = Math.round(v.w * scale),
        VH = Math.round(v.h * scale);
      const buf = Buffer.alloc(VW * VH * 3);
      for (let y = 0; y < VH; y++)
        rgb.copy(buf, y * VW * 3, ((Y + y) * PW + X) * 3, ((Y + y) * PW + X + VW) * 3);
      const d = decodeRGB(buf, VW, VH);
      if (d.ok && d.frame != null) {
        const site = fileToSite(b.segments, d.frame / b.fps);
        if (site != null) {
          const off = (site - want) * b.fps;
          offs.push(site);
          stamp = `site ${site.toFixed(3)} off ${off.toFixed(1)}f`;
        } else stamp = `frame ${d.frame} (outside segments)`;
      } else stamp = "no stamp";
    }
    console.log(
      `   ${b.id.padEnd(12)} count ${String(got).padStart(3)} expect ${exp ? exp[b.id] : "?"} ${ok ? "ok " : "FAIL"} video=${info.video[b.id]} ${stamp}`,
    );
  }
  if (offs.length > 1)
    console.log(
      `   spread ${((Math.max(...offs) - Math.min(...offs)) * 1000).toFixed(0)} ms across ${offs.length} bays`,
    );
  if (args.shot) fs.copyFileSync(tmp, `${args.shot}-${k}.png`);
  await page.waitForTimeout(+(args.gap ?? 3) * 1000);
}
fs.rmSync(tmp, { force: true });
if (errors.length) console.log("page errors:\n  " + [...new Set(errors)].slice(0, 10).join("\n  "));
console.log(fails ? `COUNT FAILS: ${fails}` : "counts ok");
await browser.close();
