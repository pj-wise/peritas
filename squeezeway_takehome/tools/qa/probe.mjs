// Shared in-page probe for QA drills. Reads, in ONE JS tick: siteNow, delay, every [data-bay][data-count],
// the store's bay/video/stream state, and the top 30 rows of every <video> drawn at native size.
// Stamps are decoded in Node with tools/stamp.mjs decodeRGB -> file frame -> file t (frame/fps) -> site t via segments.
import { chromium } from "playwright";
import fs from "node:fs";
import { decodeRGB } from "../stamp.mjs";

export const ROWS = 30;
export async function launch({ w = 1920, h = 1080 } = {}) {
  const browser = await chromium.launch({ args: ["--autoplay-policy=no-user-gesture-required"] });
  const page = await browser.newPage({ viewport: { width: w, height: h } });
  const errors = [];
  page.on("pageerror", (e) => errors.push("pageerror: " + String(e).slice(0, 300)));
  page.on(
    "console",
    (m) => m.type() === "error" && errors.push("console: " + m.text().slice(0, 300)),
  );
  return { browser, page, errors };
}

export function loadTruth(file) {
  return JSON.parse(fs.readFileSync(file, "utf8"));
}
export function expectedAt(truth, T) {
  const out = Object.fromEntries(Object.keys(truth.final).map((b) => [b, 0]));
  for (const e of truth.timeline) if (e.arr <= T) out[e.bay] = e.count;
  return out;
}
export function fileToSite(segs, ft) {
  for (const g of segs)
    if (g.file_t - 0.02 <= ft && ft < g.file_t + g.duration + 0.02) return g.site_t + ft - g.file_t;
  return null;
}

export async function snap(page, { stamps = true } = {}) {
  const raw = await page.evaluate(
    ({ ROWS, stamps }) => {
      const W = window.__wall;
      if (!W) return { noWall: true };
      const st = W.store.getState();
      const siteNow = W.clock.siteNow();
      const vids = [];
      if (stamps)
        for (const v of document.querySelectorAll("video")) {
          const label = v.closest("section")?.getAttribute("aria-label")?.replace(/^Bay /, "");
          const vw = v.videoWidth,
            vh = v.videoHeight;
          const rec = {
            label,
            vw,
            vh,
            ct: v.currentTime,
            paused: v.paused,
            rs: v.readyState,
            rate: v.playbackRate,
          };
          if (vw && vh && v.readyState >= 2) {
            try {
              const c = document.createElement("canvas");
              c.width = vw;
              c.height = ROWS;
              const ctx = c.getContext("2d", { willReadFrequently: true });
              ctx.drawImage(v, 0, 0, vw, vh);
              const d = ctx.getImageData(0, 0, vw, ROWS).data;
              let s = "";
              for (let i = 0; i < d.length; i += 4)
                s += String.fromCharCode(d[i], d[i + 1], d[i + 2]);
              rec.rgb = btoa(s);
            } catch (e) {
              rec.err = String(e);
            }
          }
          vids.push(rec);
        }
      const counts = Object.fromEntries(
        [...document.querySelectorAll("[data-bay][data-count]")].map((e) => [
          e.dataset.bay,
          +e.dataset.count,
        ]),
      );
      return {
        siteNow,
        delay: W.clock.delay,
        counts,
        vids,
        bays: Object.values(st.bays).map((b) => ({
          id: b.id,
          fps: b.fps,
          segments: b.segments,
          lifecycle: b.lifecycle,
        })),
        video: Object.fromEntries(
          Object.entries(st.video || {}).map(([k, v]) => [
            k,
            { state: v.state, lagS: v.lagS ?? v.health?.lagS },
          ]),
        ),
        detector: st.detector
          ? Object.fromEntries(
              Object.entries(st.detector).map(([k, v]) => [
                k,
                typeof v === "object" ? (v.state ?? JSON.stringify(v).slice(0, 40)) : v,
              ]),
            )
          : null,
        stream: st.stream?.status,
        malformed: st.stream?.malformed,
      };
    },
    { ROWS, stamps },
  );
  if (raw.noWall) return raw;
  raw.want = raw.siteNow - raw.delay;
  for (const v of raw.vids) {
    const b = raw.bays.find((x) => x.id === v.label);
    if (!v.rgb || !b) continue;
    const buf = Buffer.from(v.rgb, "base64");
    delete v.rgb;
    const d = decodeRGB(buf, v.vw, ROWS);
    // The strip holds k whole 26-cell copies across the width; resample at cellW = vw / (26k) (robust for portrait 360 px).
    if (d.ok && d.cellW && d.bitRows) {
      const k = Math.max(1, Math.round(v.vw / d.cellW / 26)),
        cw = v.vw / (26 * k),
        y = Math.floor((d.bitRows[0] + d.bitRows[1]) / 2);
      const bit = (i) => {
        const x = Math.floor((i + 0.5) * cw),
          o = (y * v.vw + x) * 3;
        return (buf[o] + buf[o + 1] + buf[o + 2]) / 3 > 127 ? 1 : 0;
      };
      const a = Array.from({ length: 26 }, (_, i) => bit(i)),
        val = (x) => x.reduce((q, z) => q * 2 + z, 0);
      d.streamIndex = val(a.slice(3, 9));
      d.frame = val(a.slice(9, 25));
      d.parityEven =
        a.slice(3, 26).reduce((q, z) => q + z, 0) % 2 === 0 && a.slice(0, 3).join("") === "101";
    }
    if (!d.ok || d.frame == null || !d.parityEven) {
      v.stamp = "undecoded";
      continue;
    }
    v.frame = d.frame;
    v.streamIndex = d.streamIndex;
    v.site = fileToSite(b.segments, d.frame / b.fps);
    if (v.site != null) v.offFraw = (v.site - raw.want) * b.fps;
    if (v.site != null && ["live", "buffering", "behind"].includes(raw.video[v.label]?.state))
      v.offF = (v.site - raw.want) * b.fps;
  }
  return raw;
}

export function stats(xs) {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b),
    q = (p) => s[Math.min(s.length - 1, Math.floor(p * s.length))];
  return {
    n: s.length,
    min: +s[0].toFixed(2),
    p50: +q(0.5).toFixed(2),
    p90: +q(0.9).toFixed(2),
    max: +s[s.length - 1].toFixed(2),
    mean: +(s.reduce((a, b) => a + b, 0) / s.length).toFixed(2),
  };
}
