/**
 * Shared by vitest's globalSetup.ts and eval/run.ts — both need a working,
 * transaction-capable MongoDB when running in CI (GitHub Actions sets
 * CI=true by convention), and neither should touch the real dev database
 * to get one. A single-node replica set (not a plain standalone
 * MongoMemoryServer) — orgSeed.ts's seedOrgDefaults() uses a transaction,
 * and MongoDB only allows those on a replica set member or mongos.
 *
 * No-op outside CI: a local run (either `npm test` or `npm run eval`)
 * keeps using whatever MONGODB_URI is already in .env (the real dev
 * database), exactly as it does today.
 */
export async function startCiMongoIfNeeded(): Promise<() => Promise<void>> {
  if (!process.env.CI) return async () => {};
  const { MongoMemoryReplSet } = await import("mongodb-memory-server");
  const replSet = await MongoMemoryReplSet.create({ replSet: { count: 1, dbName: "test" } });
  process.env.MONGODB_URI = replSet.getUri();
  return async () => {
    await replSet.stop();
  };
}
