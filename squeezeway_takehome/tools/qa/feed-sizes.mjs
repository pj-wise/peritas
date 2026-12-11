// Feed sizes per tile across viewports. Every 16:9 feed should fill its video slot edge to edge
// and all 16:9 feeds should match; "cover" is the share of the window that is camera picture.
//   node feed-sizes.mjs [http://localhost:3000]
import { launch } from "./probe.mjs";
const base = process.argv[2] ?? "http://localhost:3000";
const sizes = [
  [1920, 1080],
  [1366, 768],
  [1440, 900],
  [1713, 1315],
  [1329, 1250],
  [1280, 1024],
  [2560, 1080],
];
for (const [w, h] of sizes) {
  for (const desk of [false, true]) {
    const { browser, page } = await launch({ w, h });
    await page.addInitScript((d) => {
      try {
        localStorage.setItem("wall.desk", d ? "1" : "0");
      } catch {}
    }, desk);
    await page.goto(`${base}/app/`);
    await page.waitForFunction(
      () => document.querySelectorAll("section[aria-label^='Bay '] video").length > 0,
      null,
      { timeout: 30000 },
    );
    await page.waitForTimeout(1500);
    const r = await page.evaluate(() =>
      [...document.querySelectorAll("section[aria-label^='Bay ']")].map((s) => {
        const pic = s.querySelector("video").parentElement.getBoundingClientRect();
        const slot = s.querySelector("video").parentElement.parentElement.getBoundingClientRect();
        return {
          id: s.getAttribute("aria-label").slice(4),
          side: !!s.querySelector("aside"),
          pw: Math.round(pic.width),
          ph: Math.round(pic.height),
          sw: Math.round(slot.width),
          sh: Math.round(slot.height),
        };
      }),
    );
    const wide = r.filter((x) => x.pw / x.ph > 1.5);
    const fill = wide.every((x) => Math.abs(x.sw - x.pw) <= 4 || Math.abs(x.sh - x.ph) <= 4);
    const same = new Set(wide.map((x) => `${x.pw}x${x.ph}`)).size === 1;
    const cover = Math.round((100 * r.reduce((a, x) => a + x.pw * x.ph, 0)) / (w * h));
    const scroll = await page.evaluate(
      () =>
        document.documentElement.scrollHeight > innerHeight ||
        document.documentElement.scrollWidth > innerWidth,
    );
    const x = wide[0];
    console.log(
      `${`${w}x${h}`.padEnd(9)} ${desk ? "desk" : "wall"} ${r[0]?.side ? "side " : "stack"}  fill:${fill} same:${same} scroll:${scroll}  cover ${cover}%  feed ${x?.pw}x${x?.ph} in slot ${x?.sw}x${x?.sh}`,
    );
    await browser.close();
  }
}
