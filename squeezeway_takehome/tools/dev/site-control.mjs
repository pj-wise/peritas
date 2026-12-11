#!/usr/bin/env node
// Dev helper: runs server.js as a child and lets the wall's "Restart day" button restart it.
// Not part of the submission, and server.js is untouched: this only starts and stops it.
//
//   node tools/dev/site-control.mjs [--data data/train_01] [--app wall/out] [--port 8765] [--control 8766]
//
// GET  http://localhost:8766/status   {ok, t0_ms, restarts}
// POST http://localhost:8766/restart  kill server.js, start it again without --t0 (site time
//                                     back to 0), answer once the new /manifest responds.
//
// The wall shows its button only when NEXT_PUBLIC_SITE_CONTROL (dev) or ?control=<url> points here.

import { spawn } from "node:child_process";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const arg = (name, dflt) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : dflt;
};
const DATA = path.resolve(root, arg("data", "data/train_01"));
const APP = path.resolve(root, arg("app", "wall/out"));
const PORT = arg("port", "8765");
const CONTROL = parseInt(arg("control", "8766"), 10);

let child = null;
let restarts = 0;
let busy = null;

function start() {
  child = spawn(
    process.execPath,
    [path.join(root, "server.js"), "--data", DATA, "--app", APP, "--port", PORT, "--quiet"],
    {
      stdio: ["ignore", "inherit", "inherit"],
    },
  );
  const me = child;
  me.on("exit", (code, sig) => {
    if (child === me) {
      console.log(`[site-control] server.js exited (${code ?? sig}); not restarting on its own`);
      child = null;
    }
  });
}

function stop() {
  return new Promise((resolve) => {
    const c = child;
    child = null;
    if (!c || c.exitCode != null) return resolve();
    c.once("exit", () => resolve());
    c.kill();
    setTimeout(() => c.exitCode == null && c.kill("SIGKILL"), 2000);
  });
}

async function manifest(timeoutMs = 10000) {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    try {
      const r = await fetch(`http://localhost:${PORT}/manifest`);
      if (r.ok) return await r.json();
    } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("server.js did not come back");
}

async function restart() {
  await stop();
  start();
  restarts++;
  const m = await manifest();
  console.log(`[site-control] day restarted (#${restarts}), t0=${m.t0_ms}`);
  return m;
}

const send = (res, code, body) => {
  res.writeHead(code, {
    "content-type": "application/json",
    "access-control-allow-origin": "*",
    "access-control-allow-methods": "GET, POST, OPTIONS",
    "cache-control": "no-store",
  });
  res.end(JSON.stringify(body));
};

http
  .createServer(async (req, res) => {
    const url = new URL(req.url, "http://x");
    if (req.method === "OPTIONS") return send(res, 204, {});
    try {
      if (url.pathname === "/status" && req.method === "GET") {
        const m = await manifest(1500);
        return send(res, 200, { ok: true, t0_ms: m.t0_ms, restarts });
      }
      if (url.pathname === "/restart" && req.method === "POST") {
        busy ??= restart().finally(() => (busy = null));
        const m = await busy;
        return send(res, 200, { ok: true, t0_ms: m.t0_ms, restarts });
      }
      send(res, 404, { ok: false, error: "not found" });
    } catch (e) {
      send(res, 503, { ok: false, error: String(e?.message ?? e) });
    }
  })
  .listen(CONTROL, () => {
    console.log(
      `[site-control] control on http://localhost:${CONTROL}  ·  server.js on http://localhost:${PORT}/app/`,
    );
    start();
  });

const quit = () => stop().then(() => process.exit(0));
process.on("SIGINT", quit);
process.on("SIGTERM", quit);
