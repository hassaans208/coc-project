import { Schema, model, Types } from "mongoose";

export type RecruitType = "HUMAN" | "AGENT";

export interface RecruitDoc {
  type: RecruitType;
  name: string;
  email: string;
  designation: Types.ObjectId;
  clerkUserId?: string;
  phone?: string;
  provider?: string;
  model?: string;
  personaPrompt?: string;
  credential?: Types.ObjectId | null;
}

const recruitSchema = new Schema<RecruitDoc>(
  {
    type: { type: String, enum: ["HUMAN", "AGENT"], required: true },
    name: { type: String, required: true },
    email: { type: String, required: true, unique: true },
    designation: { type: Schema.Types.ObjectId, ref: "Designation", required: true },
    clerkUserId: { type: String },
    phone: { type: String },
    provider: { type: String },
    model: { type: String },
    personaPrompt: { type: String },
    credential: { type: Schema.Types.ObjectId, ref: "ApiCredential", default: null },
  },
  { timestamps: true }
);

recruitSchema.index({ clerkUserId: 1 });

export const Recruit = model<RecruitDoc>("Recruit", recruitSchema);
