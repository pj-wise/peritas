// Screenshot the wall at 1920x1080 and 1366x768 at ~site 25 s; also check no horizontal scroll and every bay tile visible.
import { launch } from "./probe.mjs";
const base = process.argv[2],
  name = process.argv[3] ?? "vp";
for (const [w, h] of [
  [1920, 1080],
  [1366, 768],
]) {
  const { browser, page, errors } = await launch({ w, h });
  await page.goto(`${base}/app/`);
  await page.waitForTimeout(8000);
  const r = await page.evaluate(() => ({
    sw: document.documentElement.scrollWidth,
    sh: document.documentElement.scrollHeight,
    tiles: [...document.querySelectorAll("section[aria-label^='Bay ']")].map((s) => {
      const b = s.getBoundingClientRect();
      return [
        s.getAttribute("aria-label"),
        Math.round(b.x),
        Math.round(b.y),
        Math.round(b.width),
        Math.round(b.height),
      ];
    }),
  }));
  const f = new URL(`shots/${name}-${w}x${h}.png`, import.meta.url).pathname;
  await page.screenshot({ path: f });
  console.log(w, h, JSON.stringify(r), "errors:", errors.length ? errors : "none", f);
  await browser.close();
}
