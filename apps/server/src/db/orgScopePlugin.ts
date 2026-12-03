import type { CallbackWithoutResultAndOptionalError, MongooseDefaultQueryMiddleware, Query, Schema } from "mongoose";

/**
 * Commit 1 of 2 for the Phase 1 orgId rollout: WARN mode. Logs every query
 * missing an orgId filter instead of throwing, so every call site can be
 * found and fixed with the app still running. Commit 2 flips MODE to
 * "strict" once the warning count is zero and the test suite passes.
 */
const MODE: "warn" | "strict" = "warn";

const QUERY_HOOKS: MongooseDefaultQueryMiddleware[] = [
  "find",
  "findOne",
  "findOneAndUpdate",
  "findOneAndDelete",
  "deleteOne",
  "deleteMany",
  "updateOne",
  "updateMany",
  "countDocuments",
];

function handleViolation(modelName: string, detail: string): void {
  const message = `[orgScope] ${modelName}: query missing orgId filter — ${detail}`;
  if (MODE === "strict") {
    throw new Error(message);
  }
  console.warn(message);
}

export function orgScopePlugin(schema: Schema, options: { modelName: string }): void {
  const { modelName } = options;

  schema.pre(QUERY_HOOKS, function (this: Query<unknown, unknown>, next: CallbackWithoutResultAndOptionalError) {
    const filter = this.getQuery();
    if (!("orgId" in filter)) {
      handleViolation(modelName, `query(${JSON.stringify(filter)})`);
    }
    next();
  });

  schema.pre("aggregate", function (next) {
    const pipeline = this.pipeline();
    const hasOrgMatch = pipeline.some(
      (stage) =>
        stage &&
        typeof stage === "object" &&
        "$match" in stage &&
        stage.$match &&
        typeof stage.$match === "object" &&
        "orgId" in stage.$match
    );
    if (!hasOrgMatch) {
      handleViolation(modelName, `aggregate(${JSON.stringify(pipeline).slice(0, 200)})`);
    }
    next();
  });
}
