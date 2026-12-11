// Long run: keep the wall open for --min minutes; every 30 s record heap and active timer/interval/raf counts.
import { launch, snap } from "./probe.mjs";
const A = Object.fromEntries(
  process.argv
    .slice(2)
    .reduce((a, x, i, arr) => (x.startsWith("--") && a.push([x.slice(2), arr[i + 1]]), a), []),
);
const { browser, page, errors } = await launch();
await page.addInitScript(() => {
  const live = { t: new Set(), i: new Set() };
  let raf = 0,
    rafTotal = 0;
  const st = window.setTimeout,
    ct = window.clearTimeout,
    si = window.setInterval,
    ci = window.clearInterval,
    r = window.requestAnimationFrame;
  window.setTimeout = function (f, ...a) {
    const id = st.call(
      window,
      (...x) => {
        live.t.delete(id);
        typeof f === "function" ? f(...x) : 0;
      },
      ...a,
    );
    live.t.add(id);
    return id;
  };
  window.clearTimeout = (id) => {
    live.t.delete(id);
    ct.call(window, id);
  };
  window.setInterval = function (...a) {
    const id = si.apply(window, a);
    live.i.add(id);
    return id;
  };
  window.clearInterval = (id) => {
    live.i.delete(id);
    ci.call(window, id);
  };
  window.requestAnimationFrame = (f) => {
    rafTotal++;
    return r.call(window, f);
  };
  window.__qaTimers = () => ({ timeouts: live.t.size, intervals: live.i.size, rafTotal });
});
await page.goto(`${A.base}/app/`);
const mins = +(A.min ?? 10),
  t0 = Date.now();
let lastRaf = 0;
while (Date.now() - t0 < mins * 60e3) {
  await page.waitForTimeout(30000);
  try {
    await page.evaluate(() => window.gc && window.gc());
  } catch {}
  const m = await page.evaluate(() => ({
    heap: performance.memory?.usedJSHeapSize,
    dom: document.getElementsByTagName("*").length,
    ...window.__qaTimers(),
    feed: window.__wall?.store.getState().feed.length,
  }));
  const s = await snap(page);
  console.log(
    JSON.stringify({
      wallMin: +((Date.now() - t0) / 60e3).toFixed(1),
      siteNow: +s.siteNow.toFixed(1),
      heapMB: +(m.heap / 1048576).toFixed(1),
      dom: m.dom,
      timeouts: m.timeouts,
      intervals: m.intervals,
      rafPerS: +((m.rafTotal - lastRaf) / 30).toFixed(1),
      feed: m.feed,
      counts: s.counts,
      video: Object.fromEntries(Object.entries(s.video).map(([k, v]) => [k, v.state])),
      offF: s.vids.map((v) => (v.offF == null ? null : +v.offF.toFixed(1))),
    }),
  );
  lastRaf = m.rafTotal;
}
console.log("errors:", errors.length ? [...new Set(errors)].slice(0, 10).join("\n  ") : "none");
await browser.close();
