import dotenv from "dotenv";
import path from "node:path";
import { fileURLToPath } from "node:url";
import readline from "node:readline/promises";
import mongoose from "mongoose";
import { connectDb } from "./db.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, "../../../.env") });

const COLLECTIONS = ["departments", "designations", "recruits", "apicredentials", "tasks", "taskevents", "rooms", "messages"];

async function main() {
  await connectDb();

  const counts: Record<string, number> = {};
  for (const name of COLLECTIONS) {
    counts[name] = await mongoose.connection.db!.collection(name).countDocuments().catch(() => 0);
  }

  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  console.log("Collections to be cleared (this app's database only):");
  for (const [name, count] of Object.entries(counts)) {
    console.log(`  ${name}: ${count}`);
  }

  if (total === 0) {
    console.log("Nothing to drop — database is already empty.");
    return;
  }

  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const answer = await rl.question(`Drop all ${total} document(s) above to start the V2 multi-tenant reset? [y/N] `);
  rl.close();

  if (answer.trim().toLowerCase() !== "y") {
    console.log("Aborted — nothing was dropped.");
    return;
  }

  for (const name of COLLECTIONS) {
    await mongoose.connection.db!.collection(name).deleteMany({});
  }
  console.log("Done — database is now empty. Run `npm run seed -- --org <orgId>` to seed a company.");
}

main()
  .catch((err) => {
    console.error("Reset failed:", err.name ?? err.constructor.name);
    process.exitCode = 1;
  })
  .finally(async () => {
    await mongoose.disconnect();
  });
