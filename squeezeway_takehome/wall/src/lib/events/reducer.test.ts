import { describe, expect, it } from "vitest";
import type { FeedItem } from "../contracts";
import { createWallStore } from "../store/wallStore";
import { createIngest } from "./ingest";
import { fakeDets } from "./testUtils";

// Synthetic ids on purpose: nothing here resembles train_01.
const P = "prime-7";
const manifest = (ids: string[]) => ({
  site: "test-site",
  t0_ms: 0,
  server_time_ms: 0,
  duration: 600,
  model_input: { width: 640, height: 640, fit: "letterbox" as const },
  defaults: [`Shadow output (model != ${P}) is not counted.`],
  streams: ids.map((id) => ({
    id,
    url: `/streams/${id}.webm`,
    width: 1280,
    height: 720,
    fps: 25,
    segments: [{ file_t: 0, site_t: 0, duration: 600 }],
  })),
});

const pour = (id: string, bay: string, size = "M", model = P, t = 10) =>
  JSON.stringify({ type: "pour", id, stream: bay, model, t_start: t, t_end: t + 3, size });
const verdict = (
  p: string,
  status: string,
  decided_at: number,
  extra: Record<string, unknown> = {},
) => JSON.stringify({ type: "verdict", pour: p, status, decided_at, ...extra });

function setup(ids = ["kiosk-a", "kiosk-b"]) {
  const store = createWallStore();
  store.getState().actions.applyManifest(manifest(ids), 0);
  const dets = fakeDets();
  const ingest = createIngest({ store, dets, siteNow: () => 100, monoNow: () => 0 });
  let seq = 0;
  const send = (...records: string[]) => {
    for (const r of records) ingest.push(++seq, r);
    ingest.flush();
  };
  const counts = (bay: string) => store.getState().counts[bay];
  const feed = () => store.getState().feed;
  return { store, ingest, dets, send, counts, feed };
}

describe("reducer: counting", () => {
  it("reads the primary model from the manifest defaults", () => {
    const { store } = setup();
    expect(store.getState().primaryModel).toBe(P);
  });

  it("effective verdict is the greatest decided_at, not the last to arrive", () => {
    const { send, counts, feed } = setup();
    send(pour("q1", "kiosk-a"));
    send(verdict("q1", "ok", 50)); // decided later, arrives first
    send(verdict("q1", "void", 40, { reason: "spill" })); // decided earlier, arrives last
    expect(counts("kiosk-a").counted).toBe(1);
    expect(counts("kiosk-a").voided).toBe(0);
    const v = feed()[0] as Extract<FeedItem, { kind: "verdict" }>;
    expect(v.kind).toBe("verdict");
    expect(v.superseded).toBe(true);
  });

  it("ties on decided_at go to the higher seq", () => {
    const { send, counts } = setup();
    send(pour("q1", "kiosk-a"), verdict("q1", "ok", 50), verdict("q1", "void", 50));
    expect(counts("kiosk-a").counted).toBe(0);
  });

  it("void → relabel → void follows the desk", () => {
    const { send, counts, feed } = setup();
    send(pour("q1", "kiosk-a", "S"));
    send(verdict("q1", "void", 20, { reason: "test pour" }));
    expect(counts("kiosk-a")).toMatchObject({ counted: 0, voided: 1 });
    send(verdict("q1", "relabel", 30, { size: "L" }));
    expect(counts("kiosk-a")).toMatchObject({
      counted: 1,
      voided: 0,
      relabeled: 1,
      bySize: { S: 0, M: 0, L: 1 },
    });
    const rel = feed()[0] as Extract<FeedItem, { kind: "verdict" }>;
    expect(rel).toMatchObject({
      status: "relabel",
      changedMind: true,
      superseded: false,
      fromSize: "S",
      toSize: "L",
    });
    send(verdict("q1", "void", 40, { reason: "spill" }));
    expect(counts("kiosk-a")).toMatchObject({
      counted: 0,
      voided: 1,
      relabeled: 0,
      bySize: { S: 0, M: 0, L: 0 },
    });
    expect((feed()[0] as Extract<FeedItem, { kind: "verdict" }>).changedMind).toBe(true);
  });

  it("a verdict before its pour applies when the pour arrives", () => {
    const { send, counts, feed } = setup();
    send(verdict("q9", "void", 5));
    expect(counts("kiosk-b")).toBeUndefined();
    expect((feed()[0] as Extract<FeedItem, { kind: "verdict" }>).bay).toBeNull();
    send(pour("q9", "kiosk-b"));
    expect(counts("kiosk-b")).toMatchObject({ counted: 0, voided: 1 });
    expect(feed().find((f) => f.kind === "verdict")?.bay).toBe("kiosk-b");
  });

  it("a verdict for an unknown pour changes nothing", () => {
    const { send, counts } = setup();
    send(pour("q1", "kiosk-a"), verdict("nope", "void", 5));
    expect(counts("kiosk-a").counted).toBe(1);
  });

  it("a duplicate pour counts once; first copy wins", () => {
    const { send, counts } = setup();
    send(pour("q1", "kiosk-a", "S"), pour("q1", "kiosk-a", "L"));
    expect(counts("kiosk-a")).toMatchObject({ counted: 1, bySize: { S: 1, M: 0, L: 0 } });
  });

  it("shadow pours are never counted", () => {
    const { send, counts, feed } = setup();
    send(pour("q1", "kiosk-a"), pour("q1-shadow", "kiosk-a", "M", "other-shadow"));
    expect(counts("kiosk-a")).toMatchObject({ counted: 1, shadowPours: 1, pendingVerdicts: 1 });
    expect(feed()[0]).toMatchObject({ kind: "pour", primary: false });
  });

  it("reconnect replay (same seqs twice) changes nothing", () => {
    const { ingest, store } = setup();
    const recs = [pour("q1", "kiosk-a"), pour("q2", "kiosk-a"), verdict("q2", "void", 30)];
    recs.forEach((r, i) => ingest.push(i + 1, r));
    ingest.flush();
    const before = store.getState().counts;
    const feedLen = store.getState().feed.length;
    recs.forEach((r, i) => expect(ingest.push(i + 1, r)).toBe(false));
    ingest.flush();
    expect(store.getState().counts).toEqual(before);
    expect(store.getState().feed.length).toBe(feedLen);
  });

  it("caps the feed at 200, newest first", () => {
    const { send, feed } = setup();
    const recs = Array.from({ length: 250 }, (_, i) => pour(`q${i}`, "kiosk-a"));
    send(...recs);
    expect(feed().length).toBe(200);
    expect(feed()[0]).toMatchObject({ pourId: "q249" });
  });

  it("lastPour is the most recent counted pour", () => {
    const { send, counts } = setup();
    send(
      pour("q1", "kiosk-a", "S", P, 10),
      pour("q2", "kiosk-a", "L", P, 20),
      verdict("q2", "void", 30),
    );
    expect(counts("kiosk-a").lastPour).toMatchObject({ id: "q1", size: "S" });
  });
});

describe("reducer: health and dets", () => {
  it("counts malformed per bay and unknown types separately; dets go to the registry only", () => {
    const { send, store, dets } = setup();
    send(
      JSON.stringify({
        type: "det",
        stream: "kiosk-a",
        model: P,
        frame_idx: 0,
        t: 1,
        boxes: [{ cls: "cup", conf: 0.9, track: 1, bbox: [1, 2, 30, 40] }],
      }),
      JSON.stringify({
        type: "det",
        stream: "kiosk-a",
        model: P,
        frame_idx: 0,
        t: 1,
        boxes: [{ cls: "cup", conf: "x", track: 1, bbox: [1, 2, 3, 4] }],
      }),
      '{"type":"det"',
      JSON.stringify({ type: "mystery" }),
    );
    const h = store.getState().stream;
    expect(h).toMatchObject({
      malformed: 2,
      unknownType: 1,
      malformedByBay: { "kiosk-a": 1 },
      lastSeq: 4,
    });
    expect(h.recentBad[0].seq).toBe(3);
    expect(dets.fed.length).toBe(1);
    expect(dets.fed[0]).toMatchObject({ bay: "kiosk-a", seq: 1, t: 1 });
  });
});

describe("store: bays", () => {
  it("diffs manifests: append, remove (keeping counts), revive", () => {
    const { store, send } = setup(["kiosk-a", "kiosk-b"]);
    const a = store.getState().actions;
    expect(Object.values(store.getState().bays).map((b) => [b.id, b.order, b.addedAt])).toEqual([
      ["kiosk-a", 0, null],
      ["kiosk-b", 1, null],
    ]);
    send(pour("q1", "kiosk-b"));
    a.applyManifest(manifest(["kiosk-a", "kiosk-c"]), 12);
    let bays = store.getState().bays;
    expect(bays["kiosk-b"]).toMatchObject({ lifecycle: "removed", removedAt: 12 });
    expect(bays["kiosk-c"]).toMatchObject({ lifecycle: "active", order: 2, addedAt: 12 });
    expect(store.getState().counts["kiosk-b"].counted).toBe(1);
    a.applyManifest(manifest(["kiosk-a", "kiosk-b", "kiosk-c"]), 20);
    bays = store.getState().bays;
    expect(bays["kiosk-b"]).toMatchObject({
      lifecycle: "active",
      order: 1,
      addedAt: 20,
      removedAt: null,
    });
  });

  it("stream_added / stream_removed records update bays", () => {
    const { store, send, feed } = setup(["kiosk-a"]);
    const spec = {
      id: "kiosk-z",
      url: "/streams/kiosk-z.webm",
      width: 640,
      height: 480,
      fps: 15,
      segments: [{ file_t: 0, site_t: 30, duration: 60 }],
    };
    send(JSON.stringify({ type: "stream_added", stream: "kiosk-z", manifest: spec }));
    expect(store.getState().bays["kiosk-z"]).toMatchObject({
      lifecycle: "active",
      order: 1,
      addedAt: 100,
    });
    expect(feed()[0]).toMatchObject({ kind: "stream_added", bay: "kiosk-z" });
    send(JSON.stringify({ type: "stream_removed", stream: "kiosk-a" }));
    expect(store.getState().bays["kiosk-a"]).toMatchObject({
      lifecycle: "removed",
      removedAt: 100,
    });
    // A manifest that still lists kiosk-a does not undo the record's removal.
    store.getState().actions.applyManifest(manifest(["kiosk-a"]), 101);
    expect(store.getState().bays["kiosk-a"].lifecycle).toBe("removed");
  });

  it("reload after a record removal: the bay comes back from the backlog as removed, with its cups", () => {
    // The current manifest no longer lists kiosk-b; the backlog has its pours and the removal.
    const { store, send } = setup(["kiosk-a"]);
    send(pour("q1", "kiosk-b"), pour("q2", "kiosk-b"));
    expect(store.getState().bays["kiosk-b"]).toMatchObject({
      lifecycle: "removed",
      order: 1,
      removedAt: null,
    });
    send(JSON.stringify({ type: "stream_removed", stream: "kiosk-b", t: 40 }));
    expect(store.getState().bays["kiosk-b"]).toMatchObject({ lifecycle: "removed", removedAt: 40 });
    send(verdict("q2", "void", 60));
    expect(store.getState().counts["kiosk-b"].counted).toBe(1);
  });

  it("stream_removed for a bay we never saw creates it as removed (same batch as its pours)", () => {
    const { store, send } = setup(["kiosk-a"]);
    send(pour("q1", "kiosk-b"), JSON.stringify({ type: "stream_removed", stream: "kiosk-b" }));
    expect(store.getState().bays["kiosk-b"]).toMatchObject({ lifecycle: "removed", order: 1 });
    expect(store.getState().counts["kiosk-b"].counted).toBe(1);
  });

  it("reload after a manifest-only removal (no record): pours alone keep the bay", () => {
    const { store, send } = setup(["kiosk-a"]);
    send(pour("q1", "kiosk-gone"), pour("q2", "kiosk-gone"), pour("q3", "kiosk-a"));
    expect(store.getState().bays["kiosk-gone"]).toMatchObject({
      lifecycle: "removed",
      url: "",
      segments: [],
    });
    expect(store.getState().counts["kiosk-gone"].counted).toBe(2);
    // Later polls that still omit it leave it alone.
    store.getState().actions.applyManifest(manifest(["kiosk-a"]), 50);
    expect(store.getState().bays["kiosk-gone"].lifecycle).toBe("removed");
  });

  it("a placeholder is revived with the real spec by stream_added or a manifest", () => {
    const { store, send } = setup(["kiosk-a"]);
    send(pour("q1", "kiosk-new"), pour("q2", "kiosk-late"));
    const spec = {
      id: "kiosk-new",
      url: "/streams/kiosk-new.webm",
      width: 640,
      height: 480,
      fps: 15,
      segments: [{ file_t: 0, site_t: 30, duration: 60 }],
    };
    send(JSON.stringify({ type: "stream_added", stream: "kiosk-new", manifest: spec }));
    expect(store.getState().bays["kiosk-new"]).toMatchObject({
      lifecycle: "active",
      url: spec.url,
      width: 640,
      order: 1,
    });
    store.getState().actions.applyManifest(manifest(["kiosk-a", "kiosk-late"]), 70);
    expect(store.getState().bays["kiosk-late"]).toMatchObject({
      lifecycle: "active",
      url: "/streams/kiosk-late.webm",
      width: 1280,
      addedAt: 70,
    });
    expect(store.getState().counts["kiosk-late"].counted).toBe(1);
  });

  it("a backfill that beats the first manifest makes no placeholders; manifest order wins", () => {
    const store = createWallStore();
    const ingest = createIngest({ store, dets: fakeDets(), siteNow: () => NaN, monoNow: () => 0 });
    ingest.push(1, pour("q1", "kiosk-b"));
    ingest.push(2, pour("q2", "kiosk-a"));
    ingest.flush();
    expect(store.getState().bays).toEqual({});
    store.getState().actions.applyManifest(manifest(["kiosk-a", "kiosk-b"]), 0);
    ingest.flush(); // the client schedules this on a primary/site change
    expect(Object.values(store.getState().bays).map((b) => [b.id, b.order, b.lifecycle])).toEqual([
      ["kiosk-a", 0, "active"],
      ["kiosk-b", 1, "active"],
    ]);
    expect(store.getState().counts["kiosk-b"].counted).toBe(1);
  });

  it("falls back to v1 when the defaults name no primary", () => {
    const store = createWallStore();
    store.getState().actions.applyManifest({ ...manifest(["x"]), defaults: ["nothing here"] }, 0);
    expect(store.getState().primaryModel).toBe("v1");
  });

  it("reset wipes counts and feed but keeps the site's bays", () => {
    const { store, send } = setup(["kiosk-a"]);
    send(pour("q1", "kiosk-a"));
    store.getState().actions.reset();
    const s = store.getState();
    expect(s.counts).toEqual({});
    expect(s.feed).toEqual([]);
    expect(s.bays["kiosk-a"]).toMatchObject({ lifecycle: "active", addedAt: null });
  });

  it("ignores a broken manifest without throwing", () => {
    const store = createWallStore();
    expect(() => store.getState().actions.applyManifest({} as never, 0)).not.toThrow();
    expect(() => store.getState().actions.applyManifest(null as never, 0)).not.toThrow();
  });
});

describe("records from the future (D-108)", () => {
  it("a verdict decided after site time now is dropped as malformed and can't override", () => {
    // setup()'s clock reads site time 100
    const { send, counts, store } = setup();
    send(pour("f1", "kiosk-a"), verdict("f1", "void", 900), verdict("f1", "ok", 40));
    expect(counts("kiosk-a").counted).toBe(1);
    expect(store.getState().stream.malformed).toBe(1);
  });
});
