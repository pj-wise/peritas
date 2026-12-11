import { describe, expect, it } from "vitest";
import { createFixtureRuntime, SCENARIOS } from "./fixtures";
import {
  selectBayIds,
  selectRemovedBayIds,
  selectSummary,
  selectTileHealth,
  selectFeed,
} from "./selectors";

describe("selectors over fixtures", () => {
  it("every scenario derives a summary without throwing", () => {
    for (const name of SCENARIOS) {
      const s = createFixtureRuntime(name).store.getState();
      const sum = selectSummary(s);
      expect(sum.bays + sum.removed).toBe(selectBayIds(s).length);
      for (const id of selectBayIds(s)) expect(selectTileHealth(id)(s).label).toBeTruthy();
    }
  });
  it("removed bays keep their count in the total", () => {
    const s = createFixtureRuntime("one-removed").store.getState();
    const [rm] = selectRemovedBayIds(s);
    expect(s.counts[rm].counted).toBeGreaterThan(0);
    const total = Object.values(s.counts).reduce((a, c) => a + c.counted, 0);
    expect(selectSummary(s).totalCups).toBe(total);
  });
  it("503 bay is bad, behind bay is warn", () => {
    expect(selectSummary(createFixtureRuntime("one-503").store.getState()).troubled).toBe(1);
    const s = createFixtureRuntime("one-behind").store.getState();
    const lvls = selectBayIds(s).map((id) => selectTileHealth(id)(s));
    expect(lvls.find((h) => h.level === "warn")?.label).toMatch(/^Behind \d/);
  });
  it("feed filters by bay", () => {
    const s = createFixtureRuntime("all-healthy").store.getState();
    const id = selectBayIds(s)[0];
    expect(selectFeed(50, id)(s).every((f) => f.bay === id)).toBe(true);
  });
});
