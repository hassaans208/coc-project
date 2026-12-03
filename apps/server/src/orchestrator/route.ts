import { getDepth } from "./authority.js";
import type { DesignationPlain } from "./types.js";

export interface RouteInput {
  category: string;
  departmentId: string;
}

/**
 * Picks the most junior (deepest) designation in the department whose
 * authority.canDecide covers the category. Budget is deliberately not a
 * routing filter — it's checked when the assignee acts, so an agent whose
 * budget is too small still receives the task and escalates through the
 * chain of command rather than being skipped over.
 */
export function routeToDesignation(input: RouteInput, designations: DesignationPlain[]): DesignationPlain | null {
  const candidates = designations.filter(
    (d) => d.departmentId === input.departmentId && d.authority.canDecide.includes(input.category)
  );

  if (candidates.length === 0) return null;

  return candidates.reduce((deepest, current) =>
    getDepth(current, designations) > getDepth(deepest, designations) ? current : deepest
  );
}
