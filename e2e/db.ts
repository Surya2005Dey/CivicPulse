// Direct access to the TEST database only, for things a browser cannot do (such as letting days pass).
import mongoose from "mongoose";
import { E2E_DB_NAME, E2E_MONGODB_URI } from "./env";

let client: InstanceType<typeof mongoose.mongo.MongoClient> | undefined;

export function testDb() {
  client ??= new mongoose.mongo.MongoClient(E2E_MONGODB_URI);
  const db = client.db();
  if (db.databaseName !== E2E_DB_NAME) throw new Error(`Refusing to use "${db.databaseName}".`);
  return db;
}

export async function closeDb() {
  await client?.close();
  client = undefined;
}

export const objectId = (id: string) => new mongoose.Types.ObjectId(id);

export const issueDoc = async (id: string) => (await testDb().collection("issues").findOne({ _id: objectId(id) }))!;

/**
 * The app limits reports, comments and uploads per person per hour or day. A test run files
 * far more than a person would, so what earlier tests made is moved back in time.
 */
export async function ageEarlierActivity() {
  const db = testDb();
  const twoDaysAgo = new Date(Date.now() - 48 * 3600_000);
  const hourAgo = new Date(Date.now() - 3600_000);
  for (const name of ["issues", "comments"]) {
    await db.collection(name).updateMany({ createdAt: { $gt: hourAgo } }, { $set: { createdAt: new Date(Date.now() - 2 * 3600_000) } });
  }
  await db.collection("media").updateMany({ createdAt: { $gt: twoDaysAgo } }, { $set: { createdAt: twoDaysAgo } });
}
