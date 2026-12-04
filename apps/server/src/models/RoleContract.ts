import { Schema, model, Types } from "mongoose";
import { orgScopePlugin } from "../db/orgScopePlugin.js";

export interface ResponsibilityDoc {
  what: string;
  how: string;
}

export interface DeliverableDoc {
  name: string;
  description: string;
  outputSchema: unknown; // JSON Schema, validated via jsonSchemaToZod before use
}

export interface ExampleDoc {
  input: string;
  goodOutput: string;
  badOutput: string;
  why: string;
}

export interface RoleContractDoc {
  orgId: string;
  designation: Types.ObjectId;
  version: number;
  mission: string;
  responsibilities: ResponsibilityDoc[];
  outOfScope: string[];
  inputs: string[];
  deliverables: DeliverableDoc[];
  allowedTools: string[];
  authority: { maxBudget: number; canDecide: string[] };
  escalateWhen: string[];
  askWhen: string[];
  definitionOfDone: string[];
  style: string;
  examples: ExampleDoc[];
  /** Soft delete — managed by orgScopePlugin's softDelete option, never set directly. Invisible to normal queries once set. */
  deletedAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const responsibilitySchema = new Schema<ResponsibilityDoc>(
  { what: { type: String, required: true }, how: { type: String, required: true } },
  { _id: false }
);

const deliverableSchema = new Schema<DeliverableDoc>(
  {
    name: { type: String, required: true },
    description: { type: String, required: true },
    outputSchema: { type: Schema.Types.Mixed, required: true },
  },
  { _id: false }
);

const exampleSchema = new Schema<ExampleDoc>(
  {
    input: { type: String, required: true },
    goodOutput: { type: String, required: true },
    badOutput: { type: String, required: true },
    why: { type: String, required: true },
  },
  { _id: false }
);

const roleContractSchema = new Schema<RoleContractDoc>(
  {
    orgId: { type: String, required: true },
    designation: { type: Schema.Types.ObjectId, ref: "Designation", required: true },
    version: { type: Number, required: true },
    mission: { type: String, required: true },
    responsibilities: { type: [responsibilitySchema], required: true, default: [] },
    outOfScope: { type: [String], required: true, default: [] },
    inputs: { type: [String], required: true, default: [] },
    deliverables: { type: [deliverableSchema], required: true, default: [] },
    allowedTools: { type: [String], required: true, default: [] },
    authority: {
      maxBudget: { type: Number, required: true, default: 0 },
      canDecide: { type: [String], required: true, default: [] },
    },
    escalateWhen: { type: [String], required: true, default: [] },
    askWhen: { type: [String], required: true, default: [] },
    definitionOfDone: { type: [String], required: true, default: [] },
    style: { type: String, required: true, default: "" },
    examples: { type: [exampleSchema], required: true, default: [] },
  },
  { timestamps: true }
);

// Never mutate a published version — editing creates a new version instead,
// so {orgId, designation, version} is the natural identity.
roleContractSchema.index({ orgId: 1, designation: 1, version: 1 }, { unique: true });
roleContractSchema.plugin(orgScopePlugin, { modelName: "RoleContract", softDelete: true });

export const RoleContract = model<RoleContractDoc>("RoleContract", roleContractSchema);
