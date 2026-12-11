import { describe, expect, it } from "vitest";
import { wait503 } from "./bayController";

describe("wait503 (D-414)", () => {
  it("follows the camera's Retry-After, not our longer backoff", () => {
    expect(wait503(2, 5000)).toBe(2000);
    expect(wait503(1, 10000)).toBe(1000);
  });
  it("falls back to our backoff without a usable Retry-After", () => {
    expect(wait503(null, 3000)).toBe(3000);
    expect(wait503(undefined, 4000)).toBe(4000);
    expect(wait503(Number.NaN, 2500)).toBe(2500);
    expect(wait503(-1, 2000)).toBe(2000);
  });
  it("never retries faster than 0.5 s or later than 10 s", () => {
    expect(wait503(0, 2000)).toBe(500);
    expect(wait503(120, 2000)).toBe(10000);
  });
});
