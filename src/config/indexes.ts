import type { Db } from "mongodb";

// Creates the indexes the API relies on. Safe to run on every start.
export async function ensureIndexes(db: Db) {
  await Promise.all([
    db
      .collection("categories")
      .createIndex({ name: 1 }, { unique: true, collation: { locale: "en", strength: 2 } }),
    db
      .collection("packages")
      .createIndex({ isDeleted: 1, isAvailable: 1, hiddenByAdmin: 1, categoryId: 1, pricePerPerson: 1 }),
    db.collection("packages").createIndex({ managerId: 1, isDeleted: 1, updatedAt: -1 }),
  ]);
}
