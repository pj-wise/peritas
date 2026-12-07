// Feed sizes per tile across viewports: every 16:9 feed should fill its tile's width, and all
// 16:9 feeds should be the same size.   node feed-sizes.mjs [http://localhost:3000]
import { launch } from "./probe.mjs";
const base = process.argv[2] ?? "http://localhost:3000";
const sizes = [[1920, 1080], [1366, 768], [1440, 900], [1329, 1250], [1280, 1024], [2560, 1080]];
for (const [w, h] of sizes) {
  for (const desk of [false, true]) {
    const { browser, page } = await launch({ w, h });
    await page.addInitScript((d) => { try { localStorage.setItem("wall.desk", d ? "1" : "0"); } catch {} }, desk);
    await page.goto(`${base}/app/`);
    await page.waitForFunction(() => document.querySelectorAll("section[aria-label^='Bay '] video").length > 0, null, { timeout: 30000 });
    await page.waitForTimeout(1500);
    const r = await page.evaluate(() =>
      [...document.querySelectorAll("section[aria-label^='Bay ']")].map((s) => {
        const pic = s.querySelector("video")?.parentElement?.getBoundingClientRect();
        const slot = s.querySelector("video")?.parentElement?.parentElement?.getBoundingClientRect();
        const t = s.getBoundingClientRect();
        return { id: s.getAttribute("aria-label").slice(4), tile: Math.round(t.width), pw: Math.round(pic?.width ?? 0), ph: Math.round(pic?.height ?? 0), slotH: Math.round(slot?.height ?? 0) };
      }),
    );
    const wide = r.filter((x) => x.pw / x.ph > 1.5);
    const fill = wide.every((x) => x.tile - x.pw <= 4);
    const same = new Set(wide.map((x) => `${x.pw}x${x.ph}`)).size === 1;
    const scroll = await page.evaluate(() => document.documentElement.scrollHeight > innerHeight || document.documentElement.scrollWidth > innerWidth);
    console.log(`${w}x${h} ${desk ? "desk" : "wall"}  fill-width:${fill} same-size:${same} scroll:${scroll}  ` + r.map((x) => `${x.id} ${x.pw}x${x.ph}/tile ${x.tile} slotH ${x.slotH}`).join(" | "));
    await browser.close();
  }
}
