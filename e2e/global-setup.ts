import { execSync } from "node:child_process";
import { rmSync } from "node:fs";
import mongoose from "mongoose";
import { E2E_DB_NAME, E2E_ENV, E2E_MONGODB_URI } from "./env";

/** Drops the test database (and no other), then seeds it. */
export default async function globalSetup() {
  const client = new mongoose.mongo.MongoClient(E2E_MONGODB_URI);
  try {
    const db = client.db();
    if (db.databaseName !== E2E_DB_NAME) throw new Error(`Refusing to drop "${db.databaseName}".`);
    await db.dropDatabase();
  } finally {
    await client.close();
  }
  rmSync("e2e/.auth", { recursive: true, force: true });
  execSync("npm run seed", { stdio: "inherit", env: { ...process.env, ...E2E_ENV } });
}
