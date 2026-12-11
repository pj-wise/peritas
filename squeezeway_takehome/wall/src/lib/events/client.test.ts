import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createWallStore } from "../store/wallStore";
import { createEventClient } from "./client";
import { fakeDets } from "./testUtils";

class FakeES {
  static all: FakeES[] = [];
  readyState = 0;
  onopen: ((e: Event) => void) | null = null;
  onmessage: ((e: MessageEvent) => void) | null = null;
  onerror: ((e: Event) => void) | null = null;
  closed = false;
  constructor(public url: string) {
    FakeES.all.push(this);
  }
  open() {
    this.readyState = 1;
    this.onopen?.(new Event("open"));
  }
  msg(id: number, data: unknown) {
    this.onmessage?.({ data: JSON.stringify(data), lastEventId: String(id) } as MessageEvent);
  }
  fail(closed: boolean) {
    this.readyState = closed ? 2 : 0;
    this.onerror?.(new Event("error"));
  }
  close() {
    this.closed = true;
    this.readyState = 2;
  }
}

const pour = (id: string) => ({
  type: "pour",
  id,
  stream: "k1",
  model: "v1",
  t_start: 1,
  t_end: 2,
  size: "M",
});

describe("event client", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    FakeES.all = [];
  });
  afterEach(() => vi.useRealTimers());

  function make() {
    const store = createWallStore();
    const dets = fakeDets();
    const client = createEventClient({
      store,
      dets,
      resolveUrl: (p) => `http://site${p}`,
      siteNow: () => NaN,
      EventSourceImpl: FakeES as unknown as typeof EventSource,
    });
    return { store, dets, client };
  }

  it("backfills from since=-1, dedupes, and recreates with since=lastSeq when CLOSED", () => {
    const { store, client } = make();
    client.start();
    expect(FakeES.all[0].url).toBe("http://site/events?since=-1");
    expect(store.getState().stream.status).toBe("connecting");
    const es = FakeES.all[0];
    es.open();
    es.msg(1, pour("a"));
    es.msg(2, pour("b"));
    es.msg(2, pour("b"));
    vi.advanceTimersByTime(200);
    expect(store.getState().counts.k1.counted).toBe(2);
    expect(store.getState().stream.status).toBe("live");

    es.fail(true); // server down: EventSource gives up
    expect(store.getState().stream.status).toBe("live"); // not flushed yet
    vi.advanceTimersByTime(200);
    expect(store.getState().stream.status).toBe("reconnecting");
    vi.advanceTimersByTime(400);
    expect(FakeES.all.length).toBe(2);
    expect(FakeES.all[1].url).toBe("http://site/events?since=2");
    FakeES.all[1].fail(true);
    vi.advanceTimersByTime(6000);
    expect(store.getState().stream.status).toBe("down");
    const last = FakeES.all[FakeES.all.length - 1];
    last.open();
    last.msg(2, pour("b")); // server replays an already-applied seq
    last.msg(3, pour("c"));
    vi.advanceTimersByTime(200);
    expect(store.getState().counts.k1.counted).toBe(3);
    expect(store.getState().stream).toMatchObject({ status: "live", lastSeq: 3, reconnects: 1 });
    client.stop();
  });

  it("native reconnect (CONNECTING) is left to the browser", () => {
    const { store, client } = make();
    client.start();
    FakeES.all[0].open();
    FakeES.all[0].fail(false);
    vi.advanceTimersByTime(1000);
    expect(FakeES.all.length).toBe(1);
    expect(store.getState().stream.status).toBe("reconnecting");
    FakeES.all[0].open();
    vi.advanceTimersByTime(200);
    expect(store.getState().stream.status).toBe("live");
    client.stop();
  });

  it("resync wipes store and dets and backfills from since=-1", () => {
    const { store, dets, client } = make();
    client.start();
    const es = FakeES.all[0];
    es.open();
    es.msg(5, pour("a"));
    vi.advanceTimersByTime(200);
    client.resync();
    expect(es.closed).toBe(true);
    expect(dets.cleared).toBe(1);
    expect(store.getState().counts).toEqual({});
    expect(FakeES.all[1].url).toBe("http://site/events?since=-1");
    FakeES.all[1].open();
    FakeES.all[1].msg(1, pour("z"));
    vi.advanceTimersByTime(200);
    expect(store.getState().counts.k1.counted).toBe(1);
    client.stop();
  });

  it("does nothing harmful without EventSource (node)", () => {
    const store = createWallStore();
    const client = createEventClient({
      store,
      dets: fakeDets(),
      resolveUrl: (p) => p,
      siteNow: () => NaN,
    });
    expect(() => client.start()).not.toThrow();
    vi.advanceTimersByTime(200);
    expect(store.getState().stream.status).toBe("down");
    client.stop();
  });
});
