import { Schema, model, Types } from "mongoose";

export interface RoomDoc {
  name: string;
  isGroup: boolean;
  members: Types.ObjectId[];
}

const roomSchema = new Schema<RoomDoc>(
  {
    name: { type: String, required: true },
    isGroup: { type: Boolean, required: true, default: false },
    members: [{ type: Schema.Types.ObjectId, ref: "Recruit" }],
  },
  { timestamps: true }
);

export const Room = model<RoomDoc>("Room", roomSchema);
