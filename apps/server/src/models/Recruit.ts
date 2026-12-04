import { Schema, model, Types } from "mongoose";
import { orgScopePlugin } from "../db/orgScopePlugin.js";

export type RecruitType = "HUMAN" | "AGENT";

export interface RecruitDoc {
  orgId: string;
  type: RecruitType;
  name: string;
  email: string;
  designation: Types.ObjectId;
  clerkUserId?: string;
  slackUserId?: string;
  phone?: string;
  provider?: string;
  model?: string;
  personaPrompt?: string;
  credential?: Types.ObjectId | null;
  /** Soft delete — managed by orgScopePlugin's softDelete option, never set directly. Invisible to normal queries once set. */
  deletedAt?: Date | null;
}

const recruitSchema = new Schema<RecruitDoc>(
  {
    orgId: { type: String, required: true },
    type: { type: String, enum: ["HUMAN", "AGENT"], required: true },
    name: { type: String, required: true },
    email: { type: String, required: true },
    designation: { type: Schema.Types.ObjectId, ref: "Designation", required: true },
    clerkUserId: { type: String },
    slackUserId: { type: String },
    phone: { type: String },
    provider: { type: String },
    model: { type: String },
    personaPrompt: { type: String },
    credential: { type: Schema.Types.ObjectId, ref: "ApiCredential", default: null },
  },
  { timestamps: true }
);

// The same person (email) may belong to more than one company.
recruitSchema.index({ orgId: 1, email: 1 }, { unique: true });
recruitSchema.index({ orgId: 1, clerkUserId: 1 });
recruitSchema.plugin(orgScopePlugin, { modelName: "Recruit", softDelete: true });

export const Recruit = model<RecruitDoc>("Recruit", recruitSchema);
