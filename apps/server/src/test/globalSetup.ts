import { MongoMemoryReplSet } from "mongodb-memory-server";

let replSet: MongoMemoryReplSet | undefined;

/**
 * CI-only: a real local dev run keeps using whatever MONGODB_URI is
 * already in .env (the real dev database), exactly as it does today.
 * GitHub Actions sets CI=true in every job's environment by convention —
 * that's the signal this reads, not "is MONGODB_URI already set" (it
 * always is locally, via .env, so that wouldn't distinguish the two
 * cases). Every connectDb() call in every test file just reads
 * process.env.MONGODB_URI already; overriding it here before any test
 * file runs is the only change needed to point the whole suite at this
 * ephemeral instance instead.
 *
 * A single-node replica set (MongoMemoryReplSet), not a plain standalone
 * MongoMemoryServer — found live, running the full suite with CI=true:
 * orgSeed.ts's seedOrgDefaults() uses a transaction
 * (mongoose.startSession()/withTransaction()), and MongoDB only allows
 * transactions on a replica set member (or mongos), never a standalone
 * instance.
 */
export async function setup(): Promise<void> {
  if (!process.env.CI) return;
  replSet = await MongoMemoryReplSet.create({ replSet: { count: 1, dbName: "test" } });
  process.env.MONGODB_URI = replSet.getUri();
}

export async function teardown(): Promise<void> {
  await replSet?.stop();
}
