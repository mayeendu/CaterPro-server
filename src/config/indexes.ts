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
    db.collection("bookings").createIndex({ customerId: 1, createdAt: -1 }),
    db.collection("bookings").createIndex({ managerId: 1, status: 1, eventDate: 1 }),
    db.collection("bookings").createIndex({ customerId: 1, packageId: 1, eventDate: 1, status: 1 }),
    // The admin's "Reported problems" filter.
    db.collection("bookings").createIndex({ "issues.status": 1, createdAt: -1 }, { sparse: true }),
    db.collection("notifications").createIndex({ userId: 1, createdAt: -1 }),
    db.collection("transactions").createIndex({ transactionId: 1 }, { unique: true }),
    db
      .collection("transactions")
      .createIndex({ stripeSessionId: 1 }, { unique: true, partialFilterExpression: { stripeSessionId: { $type: "string" } } }),
    db.collection("transactions").createIndex({ paymentIntentId: 1 }, { partialFilterExpression: { paymentIntentId: { $type: "string" } } }),
    // At most one open checkout and at most one successful payment per booking, enforced by the database.
    db.collection("transactions").createIndex(
      { bookingId: 1 },
      { name: "one_pending_per_booking", unique: true, partialFilterExpression: { status: "pending" } }
    ),
    db.collection("transactions").createIndex(
      { bookingId: 1 },
      { name: "one_paid_per_booking", unique: true, partialFilterExpression: { status: "paid" } }
    ),
    db.collection("transactions").createIndex({ customerId: 1, createdAt: -1 }),
    db.collection("transactions").createIndex({ managerId: 1, createdAt: -1 }),
    db.collection("transactions").createIndex({ status: 1, paidAt: 1 }),
    db.collection("managerProfiles").createIndex({ userId: 1 }, { unique: true }),
    db.collection("reviews").createIndex({ bookingId: 1 }, { unique: true }),
    db.collection("reviews").createIndex({ packageId: 1, createdAt: -1 }),
    db.collection("reviews").createIndex({ rating: 1, createdAt: -1 }),
    db.collection("contactMessages").createIndex({ createdAt: -1 }),
    db.collection("wishlists").createIndex({ userId: 1, packageId: 1 }, { unique: true }),
    db.collection("wishlists").createIndex({ userId: 1, createdAt: -1 }),
  ]);
}
