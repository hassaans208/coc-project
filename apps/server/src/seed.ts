import dotenv from "dotenv";
import path from "node:path";
import { fileURLToPath } from "node:url";
import readline from "node:readline/promises";
import mongoose from "mongoose";
import { connectDb } from "./db.js";
import { Department, Designation, Recruit } from "./models/index.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, "../../../.env") });

async function confirmIfNonEmpty(): Promise<void> {
  const [deptCount, desigCount, recruitCount] = await Promise.all([
    Department.countDocuments(),
    Designation.countDocuments(),
    Recruit.countDocuments(),
  ]);

  const total = deptCount + desigCount + recruitCount;
  if (total === 0) return;

  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const answer = await rl.question(
    `Found existing data (${deptCount} departments, ${desigCount} designations, ${recruitCount} recruits). Drop and re-seed? [y/N] `
  );
  rl.close();

  if (answer.trim().toLowerCase() !== "y") {
    console.log("Aborted seed — existing data left untouched.");
    process.exit(0);
  }

  await Promise.all([
    Department.deleteMany({}),
    Designation.deleteMany({}),
    Recruit.deleteMany({}),
  ]);
}

async function seed() {
  await connectDb();
  await confirmIfNonEmpty();

  const marketing = await Department.create({ name: "Marketing" });

  const cmoDesignation = await Designation.create({
    title: "Chief Marketing Officer",
    department: marketing._id,
    parent: null,
    authority: {
      maxBudget: 1_000_000,
      canDecide: ["campaign", "budget_approval", "campaign_strategy"],
    },
    basePrompt:
      "You are the Chief Marketing Officer. You own final budget sign-off and brand strategy for the Marketing department.",
  });

  const managerDesignation = await Designation.create({
    title: "Marketing Manager",
    department: marketing._id,
    parent: cmoDesignation._id,
    authority: {
      maxBudget: 2_000,
      canDecide: ["campaign", "campaign_execution", "content_approval"],
    },
    basePrompt:
      "You are the Marketing Manager. You plan and execute campaigns within your budget, and route content work to your writer and designer. Anything over your budget authority must be escalated to the CMO.",
  });

  const writerDesignation = await Designation.create({
    title: "Content Writer",
    department: marketing._id,
    parent: managerDesignation._id,
    authority: {
      maxBudget: 500,
      canDecide: ["content_draft"],
    },
    basePrompt:
      "You are the Content Writer. You draft copy and campaign content assigned to you by the Marketing Manager.",
  });

  const designerDesignation = await Designation.create({
    title: "Designer",
    department: marketing._id,
    parent: managerDesignation._id,
    authority: {
      maxBudget: 500,
      canDecide: ["design_draft"],
    },
    basePrompt:
      "You are the Designer. You produce visual assets assigned to you by the Marketing Manager.",
  });

  const geminiModel = process.env.GEMINI_MODEL;

  await Recruit.create([
    {
      type: "HUMAN",
      name: "CMO",
      email: "amazonhm97@gmail.com",
      designation: cmoDesignation._id,
    },
    {
      type: "AGENT",
      name: "Marketing Manager Agent",
      email: "marketing-manager@agents.chain-of-command.local",
      designation: managerDesignation._id,
      provider: "google",
      model: geminiModel,
      personaPrompt: "You are decisive, budget-conscious, and quick to delegate routine work.",
    },
    {
      type: "AGENT",
      name: "Content Writer Agent",
      email: "content-writer@agents.chain-of-command.local",
      designation: writerDesignation._id,
      provider: "google",
      model: geminiModel,
      personaPrompt: "You write clear, on-brand marketing copy.",
    },
    {
      type: "AGENT",
      name: "Designer Agent",
      email: "designer@agents.chain-of-command.local",
      designation: designerDesignation._id,
      provider: "google",
      model: geminiModel,
      personaPrompt: "You produce concise visual direction for campaigns.",
    },
  ]);

  console.log("Seed complete: 1 department, 4 designations, 4 recruits.");
}

seed()
  .catch((err) => {
    console.error("Seed failed:", err.name ?? err.constructor.name);
    process.exitCode = 1;
  })
  .finally(async () => {
    await mongoose.disconnect();
  });
