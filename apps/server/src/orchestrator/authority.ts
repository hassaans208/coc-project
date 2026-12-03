import type { DesignationPlain } from "./types.js";

export function isWithinAuthority(designation: DesignationPlain, category: string, estimatedBudget: number): boolean {
  return designation.authority.canDecide.includes(category) && estimatedBudget <= designation.authority.maxBudget;
}

export function getDirectReports(designation: DesignationPlain, all: DesignationPlain[]): DesignationPlain[] {
  return all.filter((d) => d.parentId === designation.id);
}

export function getDepth(designation: DesignationPlain, all: DesignationPlain[]): number {
  const byId = new Map(all.map((d) => [d.id, d]));
  let depth = 0;
  let current = designation;
  while (current.parentId) {
    const parent = byId.get(current.parentId);
    if (!parent) break;
    depth += 1;
    current = parent;
  }
  return depth;
}

export function getTopOfChain(designation: DesignationPlain, all: DesignationPlain[]): DesignationPlain {
  const byId = new Map(all.map((d) => [d.id, d]));
  let current = designation;
  while (current.parentId) {
    const parent = byId.get(current.parentId);
    if (!parent) break;
    current = parent;
  }
  return current;
}
