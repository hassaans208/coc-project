import { Schema, model, Types } from "mongoose";
import { orgScopePlugin } from "../db/orgScopePlugin.js";

export interface IntegrationDoc {
  orgId: string;
  provider: "slack";
  teamId: string;
  teamName: string;
  botUserId: string;
  encryptedBotToken: string;
  iv: string;
  authTag: string;
  defaultChannelId?: string;
  connectedBy: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const integrationSchema = new Schema<IntegrationDoc>(
  {
    orgId: { type: String, required: true },
    provider: { type: String, enum: ["slack"], required: true },
    teamId: { type: String, required: true },
    teamName: { type: String, required: true },
    botUserId: { type: String, required: true },
    encryptedBotToken: { type: String, required: true },
    iv: { type: String, required: true },
    authTag: { type: String, required: true },
    defaultChannelId: { type: String },
    connectedBy: { type: Schema.Types.ObjectId, ref: "Recruit", required: true },
  },
  { timestamps: true }
);

// One workspace maps to one org, and (for now) one connected provider per org.
integrationSchema.index({ orgId: 1, provider: 1 }, { unique: true });
integrationSchema.index({ provider: 1, teamId: 1 }, { unique: true });
integrationSchema.plugin(orgScopePlugin, { modelName: "Integration" });

export const Integration = model<IntegrationDoc>("Integration", integrationSchema);
