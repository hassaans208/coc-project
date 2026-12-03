import { Schema, model, Types } from "mongoose";

export interface ApiCredentialDoc {
  label: string;
  provider: string;
  encryptedKey: string;
  iv: string;
  authTag: string;
  last4: string;
  createdBy: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const apiCredentialSchema = new Schema<ApiCredentialDoc>(
  {
    label: { type: String, required: true },
    provider: { type: String, required: true },
    encryptedKey: { type: String, required: true },
    iv: { type: String, required: true },
    authTag: { type: String, required: true },
    last4: { type: String, required: true },
    createdBy: { type: Schema.Types.ObjectId, ref: "Recruit", required: true },
  },
  { timestamps: true }
);

export const ApiCredential = model<ApiCredentialDoc>("ApiCredential", apiCredentialSchema);
