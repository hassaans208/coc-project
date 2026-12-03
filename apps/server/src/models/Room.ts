import { Schema, model, Types } from "mongoose";
import { orgScopePlugin } from "../db/orgScopePlugin.js";

export interface RoomDoc {
  orgId: string;
  name: string;
  isGroup: boolean;
  members: Types.ObjectId[];
}

const roomSchema = new Schema<RoomDoc>(
  {
    orgId: { type: String, required: true },
    name: { type: String, required: true },
    isGroup: { type: Boolean, required: true, default: false },
    members: [{ type: Schema.Types.ObjectId, ref: "Recruit" }],
  },
  { timestamps: true }
);

roomSchema.index({ orgId: 1 });
roomSchema.plugin(orgScopePlugin, { modelName: "Room" });

export const Room = model<RoomDoc>("Room", roomSchema);
