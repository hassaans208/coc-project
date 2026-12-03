import { describe, expect, it } from "vitest";
import { hasExceededHopLimit, MAX_HOPS } from "./hopLimit.js";

describe("hasExceededHopLimit", () => {
  it("is false below the limit", () => {
    expect(hasExceededHopLimit(0)).toBe(false);
    expect(hasExceededHopLimit(MAX_HOPS - 1)).toBe(false);
  });
  it("is true at and beyond the limit", () => {
    expect(hasExceededHopLimit(MAX_HOPS)).toBe(true);
    expect(hasExceededHopLimit(MAX_HOPS + 3)).toBe(true);
  });
});
