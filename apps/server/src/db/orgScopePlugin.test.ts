import dotenv from "dotenv";
import path from "node:path";
import { fileURLToPath } from "node:url";
import mongoose, { Schema } from "mongoose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, "../../../../.env") });

const { connectDb } = await import("../db.js");
const { orgScopePlugin } = await import("./orgScopePlugin.js");

// A disposable collection purely to exercise the plugin's query middleware
// against a real connection — this is what lets a present-orgId query
// actually execute (and thus prove it does NOT throw) rather than hang
// waiting for a connection that never exists.
const testSchema = new Schema({ orgId: String, name: String });
testSchema.plugin(orgScopePlugin, { modelName: "OrgScopeTestThing" });
const Thing = mongoose.models.OrgScopeTestThing ?? mongoose.model("OrgScopeTestThing", testSchema, "orgscope_plugin_test");

beforeAll(async () => {
  await connectDb();
});

afterAll(async () => {
  await Thing.collection.drop().catch(() => {});
  await mongoose.disconnect();
});

describe("orgScopePlugin (strict mode)", () => {
  it("throws on a find() with no orgId in the filter", async () => {
    await expect(Thing.find({ name: "x" })).rejects.toThrow(/missing orgId filter/);
  });

  it("throws on a findOne() with no orgId in the filter", async () => {
    await expect(Thing.findOne({ name: "x" })).rejects.toThrow(/missing orgId filter/);
  });

  it("throws on countDocuments() with no orgId in the filter", async () => {
    await expect(Thing.countDocuments({ name: "x" })).rejects.toThrow(/missing orgId filter/);
  });

  it("throws on an aggregate() whose $match has no orgId", async () => {
    await expect(Thing.aggregate([{ $match: { name: "x" } }])).rejects.toThrow(/missing orgId filter/);
  });

  it("does not throw when orgId is present in the filter", async () => {
    await expect(Thing.find({ orgId: "org_1", name: "x" })).resolves.toEqual([]);
  });

  it("does not throw when orgId is present in an aggregate $match", async () => {
    await expect(Thing.aggregate([{ $match: { orgId: "org_1", name: "x" } }])).resolves.toEqual([]);
  });
});
