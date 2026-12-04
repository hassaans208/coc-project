import type { CallbackWithoutResultAndOptionalError, MongooseDefaultQueryMiddleware, Query, Schema } from "mongoose";
import { logger } from "../logger.js";

/**
 * Commit 2 of 2 for the Phase 1 orgId rollout: STRICT mode. Warn mode (see
 * git history) found every unscoped call site by running the app, including
 * one real gap neither the grep nor the code review caught:
 * Recruit.find().populate("designation") issues its own internal
 * Designation query keyed only by _id, bypassing the outer filter entirely
 * — fixed with populate's `match` option. Verified clean (zero warnings)
 * across a full two-org live session: org creation, lazy-seed, chat task
 * creation through live Gemini, every admin page, and org switching.
 */
const MODE: "warn" | "strict" = "strict";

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
  logger.warn(message);
}

export function orgScopePlugin(schema: Schema, options: { modelName: string; softDelete?: boolean }): void {
  const { modelName, softDelete = false } = options;

  if (softDelete) {
    schema.add({ deletedAt: { type: Date, default: null } });
  }

  schema.pre(QUERY_HOOKS, function (this: Query<unknown, unknown>, next: CallbackWithoutResultAndOptionalError) {
    const filter = this.getQuery();
    if (!("orgId" in filter)) {
      handleViolation(modelName, `query(${JSON.stringify(filter)})`);
    }
    // Soft-deleted docs are invisible by default — a query that already
    // names deletedAt explicitly (e.g. the restore-verification path, or a
    // future admin recovery UI listing exactly the deleted ones) or passes
    // { includeDeleted: true } opts out of this filter, not the plugin's
    // org check above, which always applies.
    if (softDelete && !("deletedAt" in filter) && !(this.getOptions() as { includeDeleted?: boolean }).includeDeleted) {
      this.where({ deletedAt: null });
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
