import { MongoClient, type Db } from "mongodb";
import { env } from "./env.js";
import { ensureIndexes } from "./indexes.js";

const client = new MongoClient(env.mongoUri);
let db: Db | null = null;

// Reuses one connection, which also suits serverless hosting.
export async function connectDB(): Promise<Db> {
  if (db) return db;
  await client.connect();
  const database = client.db(env.dbName);
  await ensureIndexes(database);
  db = database;
  return db;
}

export function getDB(): Db {
  if (!db) throw new Error("Database not connected. Call connectDB() first.");
  return db;
}
