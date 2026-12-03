import { describe, expect, it } from "vitest";
import { getDepth, getDirectReports, getTopOfChain, isWithinAuthority } from "./authority.js";
import { allDesignations, cmo, designer, manager, writer } from "./fixtures.test-helpers.js";

describe("isWithinAuthority", () => {
  it("is true when category and budget both fit", () => {
    expect(isWithinAuthority(writer, "content_draft", 300)).toBe(true);
  });
  it("is false when budget exceeds maxBudget", () => {
    expect(isWithinAuthority(writer, "content_draft", 600)).toBe(false);
  });
  it("is false when category isn't in canDecide", () => {
    expect(isWithinAuthority(writer, "design_draft", 100)).toBe(false);
  });
});

describe("getDirectReports", () => {
  it("returns writer and designer for manager", () => {
    const reports = getDirectReports(manager, allDesignations);
    expect(reports.map((r) => r.id).sort()).toEqual([designer.id, writer.id].sort());
  });
  it("returns empty for a leaf designation", () => {
    expect(getDirectReports(writer, allDesignations)).toEqual([]);
  });
});

describe("getDepth / getTopOfChain", () => {
  it("cmo is depth 0", () => {
    expect(getDepth(cmo, allDesignations)).toBe(0);
  });
  it("writer is depth 2", () => {
    expect(getDepth(writer, allDesignations)).toBe(2);
  });
  it("top of chain from any designation is the CMO", () => {
    expect(getTopOfChain(writer, allDesignations).id).toBe(cmo.id);
    expect(getTopOfChain(manager, allDesignations).id).toBe(cmo.id);
    expect(getTopOfChain(cmo, allDesignations).id).toBe(cmo.id);
  });
});
