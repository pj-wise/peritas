// Reload drills on synthetic recordings with bay churn (tools/recordings/*). For each
// recording with faults.added/removed, simulate a page opened at `at`: the manifest
// the server would serve then (faults applied), then the backlog up to `at`.
// Expected counts come from tools/groundtruth.mjs, run into a temp dir.
// Skips when tools/ is missing (it is not part of the submission).
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { Manifest, StreamSpec } from "../contracts";
import { createWallStore } from "../store/wallStore";
import { createIngest } from "./ingest";
import { fakeDets, readLines, ROOT } from "./testUtils";

const recDir = path.join(ROOT, "tools", "recordings");
const gt = path.join(ROOT, "tools", "groundtruth.mjs");

interface Faults {
  added?: Record<string, { at: number; manifest: StreamSpec }>;
  removed?: Record<string, number>;
}

const recordings =
  fs.existsSync(recDir) && fs.existsSync(gt)
    ? fs.readdirSync(recDir).filter((n) => {
        const f = path.join(recDir, n, "faults.json");
        if (!fs.existsSync(f) || !fs.existsSync(path.join(recDir, n, "events.jsonl"))) return false;
        const j = JSON.parse(fs.readFileSync(f, "utf8")) as Faults;
        return Object.keys(j.removed ?? {}).length > 0 || Object.keys(j.added ?? {}).length > 0;
      })
    : [];

/** What server.js's currentManifest() would serve at site time `at`. */
function manifestAt(base: Manifest, faults: Faults, at: number): Manifest {
  let streams = base.streams.filter(
    (s) => !(faults.removed && s.id in faults.removed && faults.removed[s.id] <= at),
  );
  for (const [id, a] of Object.entries(faults.added ?? {}))
    if (a.at <= at && !streams.some((s) => s.id === id)) streams = [...streams, a.manifest];
  return { ...base, streams };
}

describe.skipIf(recordings.length === 0)("reload after bay churn", () => {
  for (const name of recordings) {
    const dir = path.join(recDir, name);
    const out = fs.mkdtempSync(path.join(os.tmpdir(), "wall-gt-"));
    execFileSync("node", [gt, "--data", dir, "--out", out], { stdio: "ignore" });
    const truth = JSON.parse(fs.readFileSync(path.join(out, `${name}-truth.json`), "utf8")) as {
      final: Record<string, number>;
      timeline: Array<{ arr: number; bay: string; count: number }>;
    };
    const base = JSON.parse(fs.readFileSync(path.join(dir, "manifest.json"), "utf8")) as Manifest;
    const faults = JSON.parse(fs.readFileSync(path.join(dir, "faults.json"), "utf8")) as Faults;
    const lines = readLines(path.join(dir, "events.jsonl"));
    const end = lines[lines.length - 1].arr;
    const removalTimes = Object.values(faults.removed ?? {});
    const ats = [...removalTimes.map((t) => t + 5), end + 1];

    for (const at of ats) {
      it(`${name}: reload at ${at.toFixed(1)} s keeps every bay with cups, removed ones included`, () => {
        const store = createWallStore();
        store.getState().actions.applyManifest(manifestAt(base, faults, at), at);
        const ingest = createIngest({
          store,
          dets: fakeDets(),
          siteNow: () => at,
          monoNow: () => 0,
        });
        for (const l of lines) if (l.arr <= at) ingest.push(l.seq, l.data);
        ingest.flush();
        const s = store.getState();

        const expected: Record<string, number> = {};
        for (const ev of truth.timeline) if (ev.arr <= at) expected[ev.bay] = ev.count;
        const got = Object.fromEntries(
          Object.keys(expected).map((b) => [b, s.counts[b]?.counted ?? 0]),
        );
        expect(got).toEqual(expected);

        for (const bay of Object.keys(expected))
          expect(s.bays[bay], `bay ${bay} missing`).toBeDefined();
        for (const [id, t] of Object.entries(faults.removed ?? {}))
          if (t <= at && s.bays[id]) expect(s.bays[id].lifecycle).toBe("removed");
        const orders = Object.values(s.bays).map((b) => b.order);
        expect(new Set(orders).size).toBe(orders.length);
      });
    }
  }
});
