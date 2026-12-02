// Test helpers (imported by *.test.ts only).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Det, DetBuffer, DetBufferRegistry } from "../contracts";

/** Take-home root (wall/..). */
export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");

export interface Line {
  seq: number;
  arr: number;
  data: string;
}

/** events.jsonl line: `{"seq":N,"arr":T}<TAB><record JSON as sent>`. */
export function readLines(file: string): Line[] {
  return fs
    .readFileSync(file, "utf8")
    .split("\n")
    .filter((l) => l.trim())
    .map((l) => {
      const tab = l.indexOf("\t");
      const head = JSON.parse(l.slice(0, tab)) as { seq: number; arr: number };
      return { seq: head.seq, arr: head.arr, data: l.slice(tab + 1) };
    });
}

export function fixture(name: string): Line[] {
  return readLines(path.join(path.dirname(fileURLToPath(import.meta.url)), "__fixtures__", name));
}

export function fakeDets(): DetBufferRegistry & { fed: Det[]; cleared: number } {
  const fed: Det[] = [];
  const empty: DetBuffer = {
    insert: () => {},
    match: () => null,
    pruneBefore: () => {},
    newestT: () => null,
    list: () => [],
    models: () => [],
    size: 0,
  };
  const reg = {
    fed,
    cleared: 0,
    feed: (d: Det) => void fed.push(d),
    get: () => empty,
    lateCount: () => 0,
    notePresented: () => {},
    clearAll: () => {
      fed.length = 0;
      reg.cleared++;
    },
  };
  return reg;
}
