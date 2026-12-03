import { z } from "zod";
import type { DeliverablePlain } from "./roleContractTypes.js";

/**
 * Converts a contract's shorthand output-shape notation (not full JSON
 * Schema — see the examples in V2.md and roleContractSeeds.ts, e.g.
 * `{ variants: [{ angle: "string", ... }], needsConfirmation: ["string"] }`)
 * into a zod schema. A bare type-name string becomes the matching
 * primitive; a single-element array describes the shape of its items;
 * a plain object recurses property by property; anything else is treated
 * permissively rather than rejected, since contract authors aren't writing
 * formal schemas.
 */
export function shapeToZod(shape: unknown): z.ZodType {
  if (shape === "string") return z.string();
  if (shape === "number") return z.number();
  if (shape === "boolean") return z.boolean();

  if (Array.isArray(shape)) {
    return z.array(shape.length > 0 ? shapeToZod(shape[0]) : z.unknown());
  }

  if (shape && typeof shape === "object") {
    const fields = Object.fromEntries(Object.entries(shape).map(([key, value]) => [key, shapeToZod(value)]));
    return z.object(fields);
  }

  return z.unknown();
}

/**
 * The counterpart to shapeToZod: produces a plausible sample value matching
 * the shape rather than a validator for one. Used by mock.ts so a mock
 * "decide" always produces schema-conformant output — without this, mock
 * mode's narrative-string output would fail validation against every
 * contract that declares a deliverable (which, after Phase 2a, is all of
 * them), turning every mock decision into a spurious escalation.
 */
export function generateSampleFromShape(shape: unknown): unknown {
  if (shape === "string") return "example";
  if (shape === "number") return 0;
  if (shape === "boolean") return true;

  if (Array.isArray(shape)) {
    return shape.length > 0 ? [generateSampleFromShape(shape[0])] : [];
  }

  if (shape && typeof shape === "object") {
    return Object.fromEntries(Object.entries(shape).map(([key, value]) => [key, generateSampleFromShape(value)]));
  }

  return null;
}

export interface OutputValidationResult {
  valid: boolean;
  parsed?: unknown;
  error?: string;
}

/**
 * Validates a "decide" action's output string against a deliverable's
 * schema. A designation with no declared deliverable has nothing to
 * validate against — any output is accepted, preserving the v1 behavior
 * for designations that haven't been given a contract (or whose contract
 * declares no deliverables).
 */
export function validateOutput(outputText: string | undefined, deliverable: DeliverablePlain | undefined): OutputValidationResult {
  if (!deliverable) {
    return { valid: true, parsed: outputText };
  }

  if (!outputText) {
    return { valid: false, error: "No output was provided, but this role has a declared deliverable schema" };
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(outputText);
  } catch {
    return { valid: false, error: `Output is not valid JSON: ${outputText.slice(0, 200)}` };
  }

  const schema = shapeToZod(deliverable.outputSchema);
  const result = schema.safeParse(parsedJson);
  if (!result.success) {
    return { valid: false, error: result.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`).join("; ") };
  }

  return { valid: true, parsed: result.data };
}
