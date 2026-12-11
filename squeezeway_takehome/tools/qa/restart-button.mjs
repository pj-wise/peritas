// Dev "Restart day" button, end to end: needs tools/dev/site-control.mjs and `npm run dev` running.
//   node restart-button.mjs [http://localhost:3000]
import { launch } from "./probe.mjs";
const base = process.argv[2] ?? "http://localhost:3000";
const t0 = () =>
  fetch("http://localhost:8765/manifest")
    .then((r) => r.json())
    .then((m) => m.t0_ms);
const { browser, page } = await launch({ w: 1920, h: 1080 });
await page.goto(`${base}/app/`);
const btn = page.getByRole("button", { name: /Restart day/ });
await btn.waitFor({ timeout: 30000 });
console.log("button visible:", await btn.isVisible());
await btn.click();
const confirm = page.getByRole("button", { name: /Restart the day\?/ });
console.log("asks to confirm:", await confirm.isVisible());
await page.screenshot({
  path: "shots/dev-restart-confirm.png",
  clip: { x: 1100, y: 0, width: 820, height: 110 },
});
const before = await t0();
await Promise.all([page.waitForEvent("load", { timeout: 20000 }), confirm.click()]);
console.log("page reloaded; new day (t0 changed):", (await t0()) !== before);
await browser.close();
