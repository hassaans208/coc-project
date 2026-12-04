import dotenv from "dotenv";
import path from "node:path";
import { fileURLToPath } from "node:url";
import mongoose from "mongoose";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, "../../../../.env") });

const isLive = process.argv.includes("--live");
if (!isLive) process.env.LLM_MODE = "mock";

const { startCiMongoIfNeeded } = await import("../test/ciMongo.js");
await startCiMongoIfNeeded();

const { connectDb } = await import("../db.js");
const { Department, Designation, Recruit, RoleContract } = await import("../models/index.js");
const { seedOrgDefaults } = await import("../orgSeed.js");
const { getLlmProvider } = await import("../llm/index.js");
const { getActiveContract } = await import("../orchestrator/roleContracts.js");
const { toPlainDesignation } = await import("../orchestrator/converters.js");
const { loadScenarios } = await import("./scenarios/index.js");
const { runScenario } = await import("./runScenario.js");

const ORG = "org_eval_harness";
const CMO_EMAIL = "eval-cmo@example.com";

type Outcome = Awaited<ReturnType<typeof runScenario>> | { scenario: ReturnType<typeof loadScenarios>[number]; error: string };

async function main() {
  await connectDb();

  await Promise.all([
    Department.deleteMany({ orgId: ORG }),
    Designation.deleteMany({ orgId: ORG }),
    Recruit.deleteMany({ orgId: ORG }),
    RoleContract.deleteMany({ orgId: ORG }),
  ]);
  await seedOrgDefaults(ORG, CMO_EMAIL);

  const designationDocs = await Designation.find({ orgId: ORG });
  const allDesignations = designationDocs.map(toPlainDesignation);
  const provider = getLlmProvider("google");

  const scenarios = loadScenarios();
  const results: Outcome[] = [];

  for (const scenario of scenarios) {
    const actingDesignation = allDesignations.find((d) => d.title === scenario.designationTitle);
    if (!actingDesignation) {
      results.push({ scenario, error: `No designation titled "${scenario.designationTitle}"` });
      continue;
    }
    const contract = await getActiveContract(ORG, actingDesignation.id);
    if (!contract) {
      results.push({ scenario, error: `No active RoleContract for "${scenario.designationTitle}"` });
      continue;
    }
    try {
      results.push(await runScenario(scenario, contract, actingDesignation, allDesignations, provider));
    } catch (err) {
      results.push({ scenario, error: (err as Error).message });
    }
  }

  const anyFailed = printTable(results, isLive);

  await mongoose.disconnect();
  process.exit(anyFailed ? 1 : 0);
}

function printTable(results: Outcome[], live: boolean): boolean {
  console.log(`\nEval harness — ${live ? "LIVE (real Gemini)" : "MOCK"} mode\n`);
  let passCount = 0;
  let anyFailed = false;

  for (const r of results) {
    if ("error" in r) {
      console.log(`✗ FAIL  ${r.scenario.name}\n        ERROR: ${r.error}`);
      anyFailed = true;
      continue;
    }
    if (r.passed) passCount++;
    else anyFailed = true;
    const overrideNote = r.wasOverridden ? ` [code-corrected: ${r.overrideReason}]` : "";
    console.log(`${r.passed ? "✓ PASS" : "✗ FAIL"}  ${r.scenario.name} — final action: ${r.finalAction.action}${overrideNote}`);
    for (const c of r.checks) {
      if (!c.passed) console.log(`        failed check: ${JSON.stringify(c.check)}${c.detail ? ` (${c.detail})` : ""}`);
    }
  }

  console.log(`\n${passCount}/${results.length} scenarios passed\n`);
  return anyFailed;
}

main().catch((err) => {
  console.error("Eval harness failed:", err);
  process.exit(1);
});
