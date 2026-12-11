// Trace one bay's raw video state, its tile pill and the header line over the first seconds of a day.
//   node health-trace.mjs [bay=first 503 bay] [base=http://localhost:8765] [seconds=14]
// Restart the day first (POST :8766/restart) so the trace starts near site time 0.
import { launch } from "./probe.mjs";
const bay = process.argv[2] ?? "bay5";
const base = process.argv[3] ?? "http://localhost:8765";
const secs = Number(process.argv[4] ?? 14);
const { browser, page } = await launch({ w: 1920, h: 1080 });
await page.goto(`${base}/app/`);
let last = "";
const until = Date.now() + secs * 1000;
while (Date.now() < until) {
  const r = await page.evaluate((id) => {
    const s = window.__wall?.store.getState();
    const v = s?.video[id];
    const tile =
      document.querySelector(`section[aria-label='Bay ${id}'] [data-health]`)?.textContent ?? "-";
    const head =
      document
        .querySelector("header")
        ?.innerText.replace(/\s+/g, " ")
        .match(/BAYS (.*?) [0-9]{2}:/)?.[1] ?? "-";
    return {
      t: window.__wall?.clock.displayT(),
      raw: v ? `${v.state}${v.detail ? ` (${v.detail})` : ""}` : "-",
      tile,
      head,
    };
  }, bay);
  const line = `raw=${r.raw} | tile=${r.tile} | header=${r.head}`;
  if (line !== last) console.log(`${(r.t ?? NaN).toFixed(2).padStart(6)}s  ${line}`);
  last = line;
  await page.waitForTimeout(50);
}
await browser.close();
