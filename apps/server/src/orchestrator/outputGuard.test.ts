import { describe, expect, it } from "vitest";
import { generateSampleFromShape, shapeToZod, validateOutput } from "./outputGuard.js";
import type { DeliverablePlain } from "./roleContractTypes.js";

const adVariantsDeliverable: DeliverablePlain = {
  name: "adVariants",
  description: "Ad copy variants",
  outputSchema: {
    variants: [{ angle: "string", headline: "string", body: "string", cta: "string" }],
    needsConfirmation: ["string"],
  },
};

describe("shapeToZod", () => {
  it("maps primitive type names to the matching zod primitive", () => {
    expect(shapeToZod("string").safeParse("x").success).toBe(true);
    expect(shapeToZod("string").safeParse(1).success).toBe(false);
    expect(shapeToZod("number").safeParse(1).success).toBe(true);
    expect(shapeToZod("number").safeParse("1").success).toBe(false);
    expect(shapeToZod("boolean").safeParse(true).success).toBe(true);
  });

  it("maps a single-element array to array-of-item-shape", () => {
    const schema = shapeToZod(["string"]);
    expect(schema.safeParse(["a", "b"]).success).toBe(true);
    expect(schema.safeParse([1, 2]).success).toBe(false);
  });

  it("maps a plain object recursively", () => {
    const schema = shapeToZod({ name: "string", age: "number" });
    expect(schema.safeParse({ name: "x", age: 1 }).success).toBe(true);
    expect(schema.safeParse({ name: "x" }).success).toBe(false);
  });

  it("handles the real adVariants deliverable shape from V2.md's example contract", () => {
    const schema = shapeToZod(adVariantsDeliverable.outputSchema);
    expect(
      schema.safeParse({
        variants: [{ angle: "benefit", headline: "h", body: "b", cta: "Sign up" }],
        needsConfirmation: [],
      }).success
    ).toBe(true);
    expect(schema.safeParse({ variants: "not an array" }).success).toBe(false);
  });
});

describe("generateSampleFromShape + shapeToZod round trip", () => {
  it("a generated sample always validates against its own schema — this is what keeps mock mode consistent", () => {
    const sample = generateSampleFromShape(adVariantsDeliverable.outputSchema);
    const schema = shapeToZod(adVariantsDeliverable.outputSchema);
    expect(schema.safeParse(sample).success).toBe(true);
  });
});

describe("validateOutput", () => {
  it("accepts anything when there is no deliverable to validate against", () => {
    expect(validateOutput("plain narrative output", undefined)).toEqual({ valid: true, parsed: "plain narrative output" });
  });

  it("rejects missing output when a deliverable is declared", () => {
    const result = validateOutput(undefined, adVariantsDeliverable);
    expect(result.valid).toBe(false);
    expect(result.error).toMatch(/no output/i);
  });

  it("rejects output that isn't valid JSON", () => {
    const result = validateOutput("not json at all", adVariantsDeliverable);
    expect(result.valid).toBe(false);
    expect(result.error).toMatch(/not valid JSON/);
  });

  it("rejects valid JSON that doesn't match the schema", () => {
    const result = validateOutput(JSON.stringify({ wrongField: true }), adVariantsDeliverable);
    expect(result.valid).toBe(false);
  });

  it("accepts valid JSON matching the schema and returns the parsed value", () => {
    const output = { variants: [{ angle: "benefit", headline: "h", body: "b", cta: "Go" }], needsConfirmation: ["pricing"] };
    const result = validateOutput(JSON.stringify(output), adVariantsDeliverable);
    expect(result.valid).toBe(true);
    expect(result.parsed).toEqual(output);
  });
});
