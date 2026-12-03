import { adsSpecialistScenarios } from "./adsSpecialist.js";
import { cmoScenarios } from "./cmo.js";
import { contentWriterScenarios } from "./contentWriter.js";
import { designerScenarios } from "./designer.js";
import { marketingManagerScenarios } from "./marketingManager.js";
import type { EvalScenario } from "../types.js";

export function loadScenarios(): EvalScenario[] {
  return [...cmoScenarios, ...marketingManagerScenarios, ...contentWriterScenarios, ...designerScenarios, ...adsSpecialistScenarios];
}
