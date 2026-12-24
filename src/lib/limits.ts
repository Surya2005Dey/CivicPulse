import mongoose, { Schema } from "mongoose";
import { connectDb } from "./db";
import { ServiceError } from "./errors";

// Counts work that has started but is not saved yet, so requests sent together cannot all slip under a limit.
const slotSchema = new Schema({ _id: String, pending: { type: Number, default: 0 }, at: Date });
const Slot = (mongoose.models.Slot as mongoose.Model<{ _id: string; pending: number; at: Date }>) ?? mongoose.model("Slot", slotSchema);

const STALE_MS = 60_000; // a slot left behind by a crashed server is forgotten after this

export async function withinLimit<T>(
  key: string,
  max: number,
  countSaved: () => PromiseLike<number>,
  message: string,
  work: () => Promise<T>,
): Promise<T> {
  await connectDb();
  await Slot.updateOne({ _id: key, at: { $lt: new Date(Date.now() - STALE_MS) } }, { $set: { pending: 0 } });
  const slot = await Slot.findOneAndUpdate(
    { _id: key },
    { $inc: { pending: 1 }, $set: { at: new Date() } },
    { upsert: true, returnDocument: "after" },
  ).lean();
  try {
    if ((await countSaved()) + slot!.pending > max) throw new ServiceError(message);
    return await work();
  } finally {
    await Slot.updateOne({ _id: key }, { $inc: { pending: -1 } });
  }
}
