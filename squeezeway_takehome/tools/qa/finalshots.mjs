// final-*.png: train_01 at ~site 20 s, wall + desk view, 1920x1080 and 1366x768. Desk via localStorage 'wall.desk'='1'.
import { launch, snap } from "./probe.mjs";
const base = process.argv[2];
const jobs = [];
for (const [w, h] of [
  [1920, 1080],
  [1366, 768],
])
  for (const desk of [false, true])
    jobs.push(
      (async () => {
        const { browser, page, errors } = await launch({ w, h });
        await page.addInitScript((d) => {
          try {
            localStorage.setItem("wall.desk", d ? "1" : "0");
          } catch {}
        }, desk);
        await page.goto(`${base}/app/`);
        for (let s; !(s = await snap(page, { stamps: false })).siteNow || s.siteNow < 20;)
          await page.waitForTimeout(250);
        const f = `shots/final-${desk ? "desk" : "wall"}-${w}x${h}.png`;
        const r = await page.evaluate(() => ({
          sw: document.documentElement.scrollWidth,
          tiles: document.querySelectorAll("section[aria-label^='Bay ']").length,
          counts: document.querySelectorAll("[data-bay][data-count]").length,
        }));
        await page.screenshot({ path: f });
        console.log(f, JSON.stringify(r), "errors:", errors.filter((e) => !/503/.test(e)).length);
        await browser.close();
      })(),
    );
await Promise.all(jobs);
