import { describe, expect, it } from "vitest";
import { routeToDesignation } from "./route.js";
import { allDesignations, cmo, departmentId, manager, writer } from "./fixtures.test-helpers.js";

describe("routeToDesignation", () => {
  it("routes to the most junior designation that can decide the category", () => {
    const result = routeToDesignation({ category: "content_draft", departmentId }, allDesignations);
    expect(result?.id).toBe(writer.id);
  });

  it("routes a campaign-category task to the Marketing Manager, not straight to the CMO", () => {
    const result = routeToDesignation({ category: "campaign", departmentId }, allDesignations);
    expect(result?.id).toBe(manager.id);
  });

  it("ignores budget entirely — a $5,000 campaign still routes to the Manager", () => {
    const result = routeToDesignation({ category: "campaign", departmentId }, allDesignations);
    expect(result?.id).toBe(manager.id);
    expect(result?.authority.maxBudget).toBeLessThan(5000);
  });

  it("returns null when no designation in the department covers the category", () => {
    const result = routeToDesignation({ category: "legal_review", departmentId }, allDesignations);
    expect(result).toBeNull();
  });

  it("returns null for a department with no matching designations", () => {
    const result = routeToDesignation({ category: "campaign", departmentId: "dept-engineering" }, allDesignations);
    expect(result).toBeNull();
  });

  it("falls back to the CMO when only the top of the chain covers the category", () => {
    const result = routeToDesignation({ category: "budget_approval", departmentId }, allDesignations);
    expect(result?.id).toBe(cmo.id);
  });
});
