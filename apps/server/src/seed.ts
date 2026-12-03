import dotenv from "dotenv";
import path from "node:path";
import { fileURLToPath } from "node:url";
import readline from "node:readline/promises";
import mongoose from "mongoose";
import { connectDb } from "./db.js";
import { Department, Designation, Recruit } from "./models/index.js";
import { seedOrgDefaults } from "./orgSeed.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, "../../../.env") });

const DEFAULT_CMO_EMAIL = "amazonhm97@gmail.com";

function parseArgs(): { orgId: string; cmoEmail: string } {
  const args = process.argv.slice(2);
  const orgIndex = args.indexOf("--org");
  const orgId = orgIndex !== -1 ? args[orgIndex + 1] : undefined;
  if (!orgId) {
    console.error("Usage: npm run seed -- --org <orgId> [--cmo-email <email>]");
    process.exit(1);
  }
  const emailIndex = args.indexOf("--cmo-email");
  const cmoEmail = emailIndex !== -1 ? args[emailIndex + 1] : DEFAULT_CMO_EMAIL;
  return { orgId, cmoEmail };
}

async function confirmIfNonEmpty(orgId: string): Promise<void> {
  const [deptCount, desigCount, recruitCount] = await Promise.all([
    Department.countDocuments({ orgId }),
    Designation.countDocuments({ orgId }),
    Recruit.countDocuments({ orgId }),
  ]);

  const total = deptCount + desigCount + recruitCount;
  if (total === 0) return;

  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const answer = await rl.question(
    `Org ${orgId} already has data (${deptCount} departments, ${desigCount} designations, ${recruitCount} recruits). Drop and re-seed? [y/N] `
  );
  rl.close();

  if (answer.trim().toLowerCase() !== "y") {
    console.log("Aborted seed — existing data left untouched.");
    process.exit(0);
  }

  await Promise.all([
    Department.deleteMany({ orgId }),
    Designation.deleteMany({ orgId }),
    Recruit.deleteMany({ orgId }),
  ]);
}

async function main() {
  const { orgId, cmoEmail } = parseArgs();
  await connectDb();
  await confirmIfNonEmpty(orgId);

  const result = await seedOrgDefaults(orgId, cmoEmail);
  console.log(
    result === "seeded"
      ? `Seed complete for org ${orgId}: 1 department, 4 designations, 4 recruits (CMO: ${cmoEmail}).`
      : `Org ${orgId} was already seeded by the time this ran (no-op).`
  );
}

main()
  .catch((err) => {
    console.error("Seed failed:", err.name ?? err.constructor.name);
    process.exitCode = 1;
  })
  .finally(async () => {
    await mongoose.disconnect();
  });
