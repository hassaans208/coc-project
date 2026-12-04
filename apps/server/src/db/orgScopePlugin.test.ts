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

// A second disposable collection with softDelete: true — kept separate
// from Thing above so its deletedAt filtering can't interact with the
// plain-org-check tests.
const softDeleteSchema = new Schema({ orgId: String, name: String });
softDeleteSchema.plugin(orgScopePlugin, { modelName: "OrgScopeSoftDeleteTestThing", softDelete: true });
const SoftDeletable =
  mongoose.models.OrgScopeSoftDeleteTestThing ?? mongoose.model("OrgScopeSoftDeleteTestThing", softDeleteSchema, "orgscope_plugin_softdelete_test");

beforeAll(async () => {
  await connectDb();
});

afterAll(async () => {
  await Thing.collection.drop().catch(() => {});
  await SoftDeletable.collection.drop().catch(() => {});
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

describe("orgScopePlugin (softDelete: true)", () => {
  it("hides a soft-deleted doc from a normal query, by default", async () => {
    const doc = await SoftDeletable.create({ orgId: "org_sd", name: "visible-then-deleted" });
    expect(await SoftDeletable.findOne({ orgId: "org_sd", _id: doc._id })).not.toBeNull();

    doc.deletedAt = new Date();
    await doc.save();

    expect(await SoftDeletable.findOne({ orgId: "org_sd", _id: doc._id })).toBeNull();
    expect(await SoftDeletable.find({ orgId: "org_sd" })).toHaveLength(0);
  });

  it("still shows a soft-deleted doc when { includeDeleted: true } is passed", async () => {
    const doc = await SoftDeletable.create({ orgId: "org_sd", name: "find-me-with-includeDeleted" });
    doc.deletedAt = new Date();
    await doc.save();

    const hiddenByDefault = await SoftDeletable.findOne({ orgId: "org_sd", _id: doc._id });
    expect(hiddenByDefault).toBeNull();

    const foundWithOptIn = await SoftDeletable.findOne({ orgId: "org_sd", _id: doc._id }, null, { includeDeleted: true });
    expect(foundWithOptIn).not.toBeNull();
    expect(foundWithOptIn!.deletedAt).not.toBeNull();
  });

  it("still shows a soft-deleted doc when the query already names deletedAt explicitly", async () => {
    const doc = await SoftDeletable.create({ orgId: "org_sd", name: "find-me-by-explicit-deletedAt" });
    doc.deletedAt = new Date();
    await doc.save();

    const found = await SoftDeletable.findOne({ orgId: "org_sd", _id: doc._id, deletedAt: { $ne: null } });
    expect(found).not.toBeNull();
  });

  it("a never-deleted doc is unaffected (deletedAt defaults to null, matches the default filter)", async () => {
    const doc = await SoftDeletable.create({ orgId: "org_sd", name: "never-deleted" });
    expect(doc.deletedAt).toBeNull();
    expect(await SoftDeletable.findOne({ orgId: "org_sd", _id: doc._id })).not.toBeNull();
  });
});
