import { MongoClient, type Db } from "mongodb";
import { env } from "./env.js";
import { ensureIndexes } from "./indexes.js";

const client = new MongoClient(env.mongoUri);
let db: Db | null = null;
let connecting: Promise<Db> | null = null;

// Connects once and reuses the connection. Concurrent first requests share one attempt, which suits
// serverless hosting where each new instance connects on its first request. A failed attempt is retried next time.
export function connectDB(): Promise<Db> {
  if (db) return Promise.resolve(db);
  connecting ??= (async () => {
    await client.connect();
    const database = client.db(env.dbName);
    await ensureIndexes(database);
    db = database;
    return database;
  })().catch((error: unknown) => {
    connecting = null;
    throw error;
  });
  return connecting;
}

export function getDB(): Db {
  if (!db) throw new Error("Database not connected. Call connectDB() first.");
  return db;
}
