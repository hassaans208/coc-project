import { getDefaultQueue, type JobQueue } from "./jobQueue.js";
import { runActHop, runClassifyHop } from "./run.js";
import { runPlaybookAdvance, runPlaybookStepResume } from "./playbooks.js";

/**
 * The one place that knows how to assemble the inline test/dev fallback's
 * handlers — kept separate from both run.ts and playbooks.ts so neither has
 * to import the other's handler just to build this object, on top of the
 * run.ts <-> playbooks.ts import they already have between them.
 */
export function getQueue(): JobQueue {
  return getDefaultQueue(() => ({ runClassifyHop, runActHop, runPlaybookAdvance, runPlaybookStepResume }));
}
