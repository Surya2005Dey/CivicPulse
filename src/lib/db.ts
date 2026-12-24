import mongoose from "mongoose";

const uri = process.env.MONGODB_URI ?? "mongodb://127.0.0.1:27017/civicpulse";

const cache = globalThis as unknown as {
  mongooseReady?: Promise<typeof mongoose>;
  authClient?: InstanceType<typeof mongoose.mongo.MongoClient>;
};

export function connectDb() {
  if (!cache.mongooseReady) {
    cache.mongooseReady = mongoose.connect(uri).catch((error) => {
      cache.mongooseReady = undefined;
      throw error;
    });
  }
  return cache.mongooseReady;
}

/** A plain driver client for Better Auth. It connects by itself on first use. */
export function getAuthDb() {
  cache.authClient ??= new mongoose.mongo.MongoClient(uri);
  return cache.authClient.db();
}
