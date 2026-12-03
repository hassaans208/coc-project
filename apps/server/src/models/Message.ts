import { Schema, model, Types } from "mongoose";
import { orgScopePlugin } from "../db/orgScopePlugin.js";

export interface MessageDoc {
  orgId: string;
  room: Types.ObjectId;
  sender: Types.ObjectId;
  body: string;
  createdAt: Date;
  updatedAt: Date;
}

const messageSchema = new Schema<MessageDoc>(
  {
    orgId: { type: String, required: true },
    room: { type: Schema.Types.ObjectId, ref: "Room", required: true },
    sender: { type: Schema.Types.ObjectId, ref: "Recruit", required: true },
    body: { type: String, required: true },
  },
  { timestamps: true }
);

messageSchema.index({ orgId: 1, room: 1 });
messageSchema.plugin(orgScopePlugin, { modelName: "Message" });

export const Message = model<MessageDoc>("Message", messageSchema);
