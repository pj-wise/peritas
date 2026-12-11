// Static WallState snapshots for building and screenshotting the UI without a server.
// Ids, sizes and numbers are deliberately NOT train_01's, so nothing gets tuned to it.

import type {
  Bay,
  BayCounts,
  BayId,
  ClockSnapshot,
  DetectorHealth,
  FeedItem,
  StreamHealth,
  VideoHealth,
  VideoState,
  WallState,
} from "../contracts";

export type ScenarioName =
  | "all-healthy"
  | "one-503"
  | "one-behind"
  | "one-removed"
  | "one-gap"
  | "two-bays"
  | "nine-bays"
  | "events-down";

export const SCENARIOS: ScenarioName[] = [
  "all-healthy",
  "one-503",
  "one-behind",
  "one-removed",
  "one-gap",
  "two-bays",
  "nine-bays",
  "events-down",
];

/** Site time "now" in every fixture. */
export const FIXTURE_NOW = 47.3;

type BaySeed = { id: BayId; w: number; h: number; counted: number };

const SIX: BaySeed[] = [
  { id: "kiosk-north", w: 1280, h: 720, counted: 4 },
  { id: "kiosk-south", w: 1280, h: 720, counted: 11 },
  { id: "gym-entry", w: 1280, h: 720, counted: 0 },
  { id: "upright-cam", w: 720, h: 1280, counted: 7 },
  { id: "food-court", w: 1280, h: 720, counted: 13 },
  { id: "platform-2", w: 1280, h: 720, counted: 2 },
];

function bay(seed: BaySeed, order: number, extra: Partial<Bay> = {}): Bay {
  return {
    id: seed.id,
    url: `/streams/${seed.id}.webm`,
    width: seed.w,
    height: seed.h,
    fps: 25,
    segments: [{ file_t: 0, site_t: 0, duration: 600 }],
    lifecycle: "active",
    order,
    addedAt: null,
    removedAt: null,
    ...extra,
  };
}

function counts(n: number, i: number): BayCounts {
  const voided = i % 3 === 1 ? 1 : 0;
  const relabeled = n > 3 ? 1 : 0;
  const pending = n > 0 ? 1 : 0;
  const L = Math.floor(n / 4);
  const S = Math.floor(n / 3);
  return {
    counted: n,
    voided,
    relabeled,
    pendingVerdicts: pending,
    shadowPours: i % 2,
    bySize: { S, M: n - S - L, L },
    lastPour: n > 0 ? { id: `p-${i}-${n}`, tEnd: FIXTURE_NOW - 3 - i * 2.1, size: "M" } : null,
  };
}

const video = (state: VideoState, extra: Partial<VideoHealth> = {}): VideoHealth => ({
  state,
  since: 0,
  lagS: null,
  retryAt: null,
  resumesAt: null,
  detail: null,
  ...extra,
});

const detOk = (): DetectorHealth => ({ state: "ok", since: 0, lastDetT: FIXTURE_NOW - 1 });

const CLOCK_OK: ClockSnapshot = {
  status: "ok",
  t0Ms: 1_700_000_000_000,
  delay: 0.5,
  rttMs: 3,
  lastSyncAt: 0,
  consecutiveFailures: 0,
};

const STREAM_LIVE: StreamHealth = {
  status: "live",
  since: 0,
  lastSeq: 4812,
  lastMessageAt: 0,
  malformed: 3,
  unknownType: 0,
  droppedBoxes: 1,
  recentBad: [
    {
      seq: 4101,
      reason: "bbox has x2 <= x1",
      raw: '{"type":"det","stream":"kiosk-south","boxes":[{"bbox":[90,10,40,60]',
    },
    { seq: 2210, reason: "unparseable JSON", raw: '{"type":"pour","id":"p-7"' },
    { seq: 977, reason: "t is not a finite number", raw: '{"type":"det","t":"NaN"' },
  ],
  reconnects: 1,
  malformedByBay: { "kiosk-south": 1 },
};

function feedFor(bays: Bay[]): FeedItem[] {
  const items: FeedItem[] = [];
  let seq = 4800;
  let t = FIXTURE_NOW - 0.5;
  for (let i = 0; i < 14; i++) {
    const b = bays[i % bays.length];
    const pourId = `p-${b.id}-${String(20 - i).padStart(3, "0")}`;
    if (i % 4 === 1) {
      items.push({
        key: `v-${seq}`,
        kind: "verdict",
        seq: seq--,
        bay: b.id,
        siteT: t,
        pourId,
        status: "void",
        reason: "test pour",
        fromSize: null,
        toSize: null,
        changedMind: false,
        superseded: false,
      });
    } else if (i % 4 === 3) {
      items.push({
        key: `v-${seq}`,
        kind: "verdict",
        seq: seq--,
        bay: b.id,
        siteT: t,
        pourId,
        status: "relabel",
        reason: null,
        fromSize: "M",
        toSize: "L",
        changedMind: i === 3,
        superseded: false,
      });
    } else {
      items.push({
        key: `p-${seq}`,
        kind: "pour",
        seq: seq--,
        bay: b.id,
        siteT: t,
        pourId,
        size: i % 3 === 0 ? "S" : "M",
        model: i === 6 ? "v2-shadow" : "v1",
        primary: i !== 6,
      });
    }
    t -= 2.7;
  }
  return items;
}

function base(seeds: BaySeed[]): Omit<WallState, "actions"> {
  const bays = seeds.map((s, i) => bay(s, i));
  return {
    site: "fixture-site-01",
    modelInput: { width: 416, height: 416, fit: "letterbox" },
    primaryModel: "v1",
    clock: CLOCK_OK,
    stream: STREAM_LIVE,
    bays: Object.fromEntries(bays.map((b) => [b.id, b])),
    counts: Object.fromEntries(seeds.map((s, i) => [s.id, counts(s.counted, i)])),
    video: Object.fromEntries(seeds.map((s) => [s.id, video("live")])),
    detector: Object.fromEntries(seeds.map((s) => [s.id, detOk()])),
    feed: feedFor(bays),
  };
}

export function scenario(name: ScenarioName): Omit<WallState, "actions"> {
  switch (name) {
    case "all-healthy":
      return base(SIX);
    case "one-503": {
      const s = base(SIX);
      const id = SIX[4].id;
      s.video[id] = video("unavailable", { detail: "HTTP 503 · retrying in 2 s", retryAt: 2000 });
      s.detector[id] = { state: "unknown", since: 0, lastDetT: null };
      s.feed.unshift({
        key: "cam-1",
        kind: "camera",
        seq: null,
        bay: id,
        siteT: FIXTURE_NOW - 0.2,
        state: "unavailable",
        detail: "HTTP 503",
      });
      return s;
    }
    case "one-behind": {
      const s = base(SIX);
      s.video[SIX[1].id] = video("behind", {
        lagS: 4.2,
        detail: "Uplink slower than the camera's bitrate",
      });
      return s;
    }
    case "one-removed": {
      const s = base(SIX);
      const id = SIX[2].id;
      s.bays[id] = { ...s.bays[id], lifecycle: "removed", removedAt: 31.4 };
      s.video[id] = video("removed");
      s.detector[id] = { state: "unknown", since: 0, lastDetT: 31.2 };
      s.counts[id] = counts(5, 2);
      s.feed.unshift({ key: "rm-1", kind: "stream_removed", seq: 3001, bay: id, siteT: 31.4 });
      return s;
    }
    case "one-gap": {
      const s = base(SIX);
      const id = SIX[3].id;
      s.bays[id] = {
        ...s.bays[id],
        segments: [
          { file_t: 0, site_t: 0, duration: 40 },
          { file_t: 40, site_t: 55, duration: 500 },
        ],
      };
      s.video[id] = video("gap", { resumesAt: 55 });
      s.detector[id] = { state: "unknown", since: 0, lastDetT: 39.9 };
      // and one bay whose detector went quiet while its camera plays
      s.detector[SIX[0].id] = { state: "late", since: 0, lastDetT: FIXTURE_NOW - 3.1 };
      return s;
    }
    case "two-bays":
      return base(SIX.slice(0, 2));
    case "nine-bays": {
      const seeds: BaySeed[] = [
        ...SIX,
        { id: "lobby-east", w: 1280, h: 720, counted: 21 },
        { id: "lobby-west", w: 1280, h: 720, counted: 9 },
        { id: "late-joiner", w: 1280, h: 720, counted: 1 },
      ];
      const s = base(seeds);
      s.bays["late-joiner"] = { ...s.bays["late-joiner"], addedAt: 38.0 };
      s.feed.unshift({
        key: "add-1",
        kind: "stream_added",
        seq: 4700,
        bay: "late-joiner",
        siteT: 38.0,
      });
      return s;
    }
    case "events-down": {
      const s = base(SIX);
      s.stream = { ...STREAM_LIVE, status: "down" };
      s.clock = { ...CLOCK_OK, status: "unreachable", consecutiveFailures: 4 };
      for (const id of Object.keys(s.video))
        s.video[id] = video("error", { detail: "Site server unreachable" });
      return s;
    }
  }
}
