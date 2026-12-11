// Generic drill runner: open the wall, sample counts vs truth + in-page stamp sync N times.
//   node tools/qa/run.mjs --base http://localhost:8801 --truth <truth.json> [--wait 6] [--samples 20] [--gap 1.5]
//        [--reloadAt 30,45] [--w 1920 --h 1080] [--shot shots/name] [--shotAt 40] [--json out.json]
// Prints per-sample lines, then per-bay offset distribution (frames) and spread distribution.
import { launch, snap, loadTruth, expectedAt, stats } from "./probe.mjs";
import fs from "node:fs";
const A = Object.fromEntries(
  process.argv
    .slice(2)
    .reduce((a, x, i, arr) => (x.startsWith("--") && a.push([x.slice(2), arr[i + 1]]), a), []),
);
const base = A.base,
  truth = A.truth ? loadTruth(A.truth) : null;
const { browser, page, errors } = await launch({ w: +(A.w ?? 1920), h: +(A.h ?? 1080) });
await page.goto(`${base}/app/`);
await page.waitForTimeout(+(A.wait ?? 6) * 1000);
const reloadAt = (A.reloadAt ?? "").split(",").filter(Boolean).map(Number);
const shotAt = A.shotAt ? A.shotAt.split(",").map(Number) : [];
let countFails = 0,
  countChecks = 0;
const offs = {},
  spreads = [],
  log = [];
for (let k = 0; k < +(A.samples ?? 20); k++) {
  let s = await snap(page);
  if (s.noWall) {
    console.log("no __wall");
    await page.waitForTimeout(1000);
    continue;
  }
  if (reloadAt.length && s.siteNow >= reloadAt[0]) {
    const at = reloadAt.shift();
    console.log(`-- reload at site ${s.siteNow.toFixed(1)} (planned ${at})`);
    await page.reload();
    await page.waitForTimeout(4000);
    s = await snap(page);
  }
  if (shotAt.length && s.siteNow >= shotAt[0]) {
    shotAt.shift();
    const f = `${A.shot}-${Math.round(s.siteNow)}s.png`;
    await page.screenshot({ path: f });
    console.log("shot", f);
  }
  const e1 = truth && expectedAt(truth, s.siteNow - 0.4),
    e2 = truth && expectedAt(truth, s.siteNow + 0.1);
  const bad = [];
  if (truth)
    for (const b of Object.keys(truth.final).filter(
      (b) => !(A.skip ?? "").split(",").includes(b),
    )) {
      const got = s.counts[b];
      countChecks++;
      if (!(got === e1[b] || got === e2[b])) {
        countFails++;
        bad.push(`${b}:${got}≠${e2[b]}`);
      }
    }
  const live = s.vids.filter((v) => v.offF != null);
  for (const v of live) (offs[v.label] ||= []).push(v.offF);
  const inStep = live.filter((v) => s.video[v.label]?.state !== "behind");
  if (inStep.length > 1) {
    const xs = inStep.map((v) => v.site);
    spreads.push((Math.max(...xs) - Math.min(...xs)) * 30);
  }
  const line =
    `t=${s.siteNow.toFixed(2)} sse=${s.stream} malf=${s.malformed} counts ${bad.length ? "FAIL " + bad.join(" ") : "ok"} | ` +
    s.vids
      .map(
        (v) =>
          `${v.label}:${v.offF != null ? v.offF.toFixed(1) : (s.video[v.label]?.state ?? "?") + (v.stamp ? "/" + v.stamp : "")}`,
      )
      .join(" ") +
    " | states " +
    Object.entries(s.video)
      .filter(([, x]) => x.state !== "live")
      .map(([b, x]) => `${b}=${x.state}${x.lagS ? "(" + x.lagS.toFixed(1) + "s)" : ""}`)
      .join(",");
  console.log(line);
  log.push(s);
  await page.waitForTimeout(+(A.gap ?? 1.5) * 1000);
}
const final = await snap(page, { stamps: false });
console.log(
  "final counts",
  JSON.stringify(final.counts),
  "truth final",
  truth && JSON.stringify(truth.final),
);
console.log("offset (frames, + = ahead) per bay:");
for (const [b, xs] of Object.entries(offs)) {
  const st = stats(xs);
  const within1 = xs.filter((x) => Math.abs(x) <= 1.0001).length,
    within2 = xs.filter((x) => Math.abs(x) <= 2.0001).length;
  console.log(
    `  ${b.padEnd(10)} ${JSON.stringify(st)} |off|<=1: ${within1}/${xs.length} <=2: ${within2}/${xs.length}`,
  );
}
console.log(
  "spread excl. behind (frames@30):",
  JSON.stringify(stats(spreads)),
  `<=1: ${spreads.filter((x) => x <= 1.0001).length}/${spreads.length}`,
);
console.log(
  `COUNTS ${countFails ? "FAIL " + countFails + "/" + countChecks : "ok " + countChecks + " checks"}`,
);
console.log(
  "errors:",
  errors.length ? "\n  " + [...new Set(errors)].slice(0, 15).join("\n  ") : "none",
);
if (A.json) fs.writeFileSync(A.json, JSON.stringify({ log, errors, offs, spreads }, null, 0));
await browser.close();
