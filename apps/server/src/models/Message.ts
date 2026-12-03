import { Schema, model, Types } from "mongoose";

export interface MessageDoc {
  room: Types.ObjectId;
  sender: Types.ObjectId;
  body: string;
  createdAt: Date;
  updatedAt: Date;
}

const messageSchema = new Schema<MessageDoc>(
  {
    room: { type: Schema.Types.ObjectId, ref: "Room", required: true },
    sender: { type: Schema.Types.ObjectId, ref: "Recruit", required: true },
    body: { type: String, required: true },
  },
  { timestamps: true }
);

messageSchema.index({ room: 1 });

export const Message = model<MessageDoc>("Message", messageSchema);
