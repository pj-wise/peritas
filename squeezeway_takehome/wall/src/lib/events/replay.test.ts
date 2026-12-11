// Replays the recorded events.jsonl through parse + reducer and checks the counts
// against the independent ground truth (tools/groundtruth.mjs). Skips if either is missing.
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { Manifest } from "../contracts";
import { createWallStore } from "../store/wallStore";
import { createIngest } from "./ingest";
import { fakeDets, readLines, ROOT, type Line } from "./testUtils";

const REC = process.env.WALL_RECORDING ?? "train_01";
const dataDir = path.join(ROOT, "data", REC);
const truthFile = path.join(ROOT, "tools", "out", `${REC}-truth.json`);
const have = fs.existsSync(path.join(dataDir, "events.jsonl")) && fs.existsSync(truthFile);

interface Truth {
  final: Record<string, number>;
  bays: Record<
    string,
    {
      count: number;
      voided: string[];
      relabeled: string[];
      pending: string[];
      shadow: string[];
      bySize: Record<string, number>;
    }
  >;
  timeline: Array<{ arr: number; seq: number; bay: string; count: number }>;
}

function replay(lines: Line[], { chunk = 500, twice = false } = {}) {
  const manifest = JSON.parse(
    fs.readFileSync(path.join(dataDir, "manifest.json"), "utf8"),
  ) as Manifest;
  const store = createWallStore();
  store.getState().actions.applyManifest(manifest, 0);
  const dets = fakeDets();
  const ingest = createIngest({ store, dets, siteNow: () => NaN, monoNow: () => 0 });
  const run = (ls: Line[]) => {
    for (let i = 0; i < ls.length; i += chunk) {
      for (const l of ls.slice(i, i + chunk)) ingest.push(l.seq, l.data);
      ingest.flush();
    }
  };
  run(lines);
  if (twice) run(lines); // a reconnect that replays everything
  const counts = Object.fromEntries(
    Object.entries(store.getState().counts).map(([b, c]) => [b, c.counted]),
  );
  return { store, counts, dets };
}

function truthAt(truth: Truth, t: number): Record<string, number> {
  const c: Record<string, number> = Object.fromEntries(Object.keys(truth.final).map((b) => [b, 0]));
  for (const ev of truth.timeline) if (ev.arr <= t) c[ev.bay] = ev.count;
  return c;
}

const withZeros = (truth: Truth, c: Record<string, number>) =>
  Object.fromEntries(Object.keys(truth.final).map((b) => [b, c[b] ?? 0]));

describe.skipIf(!have)(`replay ${REC} against ground truth`, () => {
  const lines = have ? readLines(path.join(dataDir, "events.jsonl")) : [];
  const truth = have ? (JSON.parse(fs.readFileSync(truthFile, "utf8")) as Truth) : ({} as Truth);

  it("final counts equal the truth", () => {
    const { counts } = replay(lines);
    expect(withZeros(truth, counts)).toEqual(truth.final);
  });

  it("per-bay detail equals the truth", () => {
    const { store } = replay(lines);
    for (const [bay, t] of Object.entries(truth.bays)) {
      const c = store.getState().counts[bay];
      expect({
        bay,
        voided: c.voided,
        relabeled: c.relabeled,
        pending: c.pendingVerdicts,
        shadow: c.shadowPours,
        bySize: c.bySize,
      }).toEqual({
        bay,
        voided: t.voided.length,
        relabeled: t.relabeled.length,
        pending: t.pending.length,
        shadow: t.shadow.length,
        bySize: t.bySize,
      });
    }
  });

  for (const at of [30, 45, 80]) {
    it(`a reload at arr <= ${at} equals the truth timeline at ${at}`, () => {
      const { counts } = replay(lines.filter((l) => l.arr <= at));
      expect(withZeros(truth, counts)).toEqual(truthAt(truth, at));
    });
  }

  it("replaying everything twice (reconnect) gives the same counts", () => {
    const { counts } = replay(lines, { twice: true, chunk: 37 });
    expect(withZeros(truth, counts)).toEqual(truth.final);
  });

  it("one big backfill batch gives the same counts and drops only the malformed lines", () => {
    const { counts, store, dets } = replay(lines, { chunk: lines.length });
    expect(withZeros(truth, counts)).toEqual(truth.final);
    const h = store.getState().stream;
    expect(h.malformed).toBeGreaterThan(0);
    expect(h.unknownType).toBe(0);
    expect(dets.fed.length + h.malformed).toBe(
      lines.filter((l) => l.data.includes('"det"')).length,
    );
  });
});
