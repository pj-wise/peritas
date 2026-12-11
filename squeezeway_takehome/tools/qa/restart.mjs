// Server restart drill: spawn server.js, open wall, kill server at --killAt site s, wait 5 s, restart with --t0, sample.
//   node tools/qa/restart.mjs --data data/train_01 --truth tools/out/train_01-truth.json --port 8805 [--killAt 35]
import { spawn } from "node:child_process";
import { launch, snap, loadTruth, expectedAt, stats } from "./probe.mjs";
const A = Object.fromEntries(
  process.argv
    .slice(2)
    .reduce((a, x, i, arr) => (x.startsWith("--") && a.push([x.slice(2), arr[i + 1]]), a), []),
);
const root = new URL("../../", import.meta.url).pathname;
const t0 = Date.now() + 300;
const start = () =>
  spawn(
    "node",
    [
      "server.js",
      "--data",
      A.data,
      "--app",
      "wall/out",
      "--port",
      A.port,
      "--t0",
      String(t0),
      "--quiet",
    ],
    { cwd: root, stdio: "ignore" },
  );
let srv = start();
const truth = loadTruth(A.truth);
const { browser, page, errors } = await launch();
await new Promise((r) => setTimeout(r, 800));
await page.goto(`http://localhost:${A.port}/app/`);
const killAt = +(A.killAt ?? 35);
for (let s; !(s = await snap(page, { stamps: false })).siteNow || s.siteNow < killAt;)
  await page.waitForTimeout(500);
srv.kill("SIGKILL");
console.log("killed at", ((Date.now() - t0) / 1000).toFixed(1));
for (let i = 0; i < 5; i++) {
  await page.waitForTimeout(1000);
  const s = await snap(page, { stamps: false });
  console.log(
    `down +${i + 1}s sse=${s.stream} counts=${JSON.stringify(s.counts)} video=${Object.values(
      s.video,
    )
      .map((v) => v.state)
      .join(",")}`,
  );
}
await page.screenshot({ path: new URL("shots/restart-down.png", import.meta.url).pathname });
srv = start();
console.log("restarted with --t0", t0);
const offs = {};
let fails = 0;
for (let k = 0; k < 24; k++) {
  await page.waitForTimeout(1500);
  const s = await snap(page);
  const e1 = expectedAt(truth, s.siteNow - 0.4),
    e2 = expectedAt(truth, s.siteNow + 0.1);
  const bad = Object.keys(truth.final).filter(
    (b) => !(s.counts[b] === e1[b] || s.counts[b] === e2[b]),
  );
  if (k >= 3) {
    fails += bad.length;
    for (const v of s.vids) if (v.offF != null) (offs[v.label] ||= []).push(v.offF);
  }
  console.log(
    `up t=${s.siteNow.toFixed(1)} sse=${s.stream} counts ${bad.length ? "FAIL " + bad.map((b) => `${b}:${s.counts[b]}≠${e2[b]}`).join(" ") : "ok"} | ${s.vids.map((v) => `${v.label}:${v.offF?.toFixed(1) ?? s.video[v.label]?.state}`).join(" ")}`,
  );
}
await page.screenshot({ path: new URL("shots/restart-up.png", import.meta.url).pathname });
for (const [b, xs] of Object.entries(offs))
  console.log(
    `  ${b} ${JSON.stringify(stats(xs))} |off|<=1 ${xs.filter((x) => Math.abs(x) <= 1).length}/${xs.length}`,
  );
console.log(
  `after-restart COUNTS ${fails ? "FAIL " + fails : "ok"} (samples from +4.5 s after restart)`,
);
console.log(
  "errors:",
  errors.length ? "\n  " + [...new Set(errors)].slice(0, 12).join("\n  ") : "none",
);
srv.kill();
await browser.close();
