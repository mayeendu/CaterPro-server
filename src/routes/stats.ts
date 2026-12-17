import { Router } from "express";
import { ObjectId, type Document } from "mongodb";
import { getDB } from "../config/db.js";
import { ACTIVE_MANAGER_STAGES, PUBLIC_PACKAGE_MATCH } from "../constants/filters.js";
import { OWING_PAYMENT_STATUSES } from "../constants/payments.js";
import { verifyToken, type AuthUser } from "../middleware/auth.js";

const router = Router();
const TZ = "Asia/Dhaka";
const IN_PROGRESS = ["confirmed", "preparation", "in_progress"];
const CLOSED = ["cancelled", "rejected"];

// Public numbers for the home and About pages. Registered before the sign-in check below.
router.get("/public", async (_req, res) => {
  const db = getDB();
  const [packages, caterers, categories, completedEvents, rating] = await Promise.all([
    db
      .collection("packages")
      .aggregate([{ $match: PUBLIC_PACKAGE_MATCH }, ...ACTIVE_MANAGER_STAGES, { $count: "n" }])
      .toArray()
      .then((r) => r[0]?.n ?? 0),
    db.collection("user").countDocuments({ role: "manager", status: { $ne: "inactive" } }),
    db.collection("categories").countDocuments(),
    db.collection("bookings").countDocuments({ status: "completed" }),
    db.collection("reviews").aggregate([{ $group: { _id: null, average: { $avg: "$rating" }, count: { $sum: 1 } } }]).toArray(),
  ]);
  res.set("Cache-Control", "public, max-age=300");
  res.json({
    success: true,
    data: {
      packages,
      caterers,
      categories,
      completedEvents,
      reviews: rating[0]?.count ?? 0,
      averageRating: rating[0] ? Math.round(rating[0].average * 10) / 10 : null,
    },
  });
});

router.use(verifyToken);

function scopeFor(user: AuthUser): Document {
  if (user.role === "customer") return { customerId: new ObjectId(user.id) };
  if (user.role === "manager") return { managerId: new ObjectId(user.id) };
  return {};
}

// "2026-01" … "2026-12": the last 12 calendar months in Dhaka, oldest first, so empty months still show.
function lastTwelveMonths() {
  const [y, m] = new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit" })
    .format(new Date())
    .split("-")
    .map(Number);
  return Array.from({ length: 12 }, (_, i) => {
    const d = new Date(Date.UTC(y, m - 1 - (11 - i), 1));
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
  });
}

// Successful payments per month (by payment date, in Dhaka time).
async function monthlyRevenue(scope: Document) {
  const months = lastTwelveMonths();
  const since = new Date(`${months[0]}-01T00:00:00+06:00`);
  const rows = await getDB()
    .collection("transactions")
    .aggregate([
      { $match: { ...scope, status: "paid", paidAt: { $gte: since } } },
      {
        $group: {
          _id: { $dateToString: { date: "$paidAt", format: "%Y-%m", timezone: TZ } },
          amount: { $sum: "$amount" },
          payments: { $sum: 1 },
        },
      },
    ])
    .toArray();
  return months.map((month) => {
    const row = rows.find((r) => r._id === month);
    return { month, amount: row?.amount ?? 0, payments: row?.payments ?? 0 };
  });
}

// One pass over the bookings for every count, the status mix and the most booked packages.
async function bookingFacets(scope: Document, withManagers: boolean) {
  const facets: Record<string, Document[]> = {
    byStatus: [{ $group: { _id: "$status", count: { $sum: 1 } } }],
    awaiting: [
      { $match: { status: "completed", paymentStatus: { $in: OWING_PAYMENT_STATUSES } } },
      { $group: { _id: null, count: { $sum: 1 }, amount: { $sum: "$totalAmount" } } },
    ],
    popular: [
      { $match: { status: { $nin: CLOSED } } },
      {
        $group: {
          _id: "$packageId",
          name: { $last: "$packageSnapshot.name" },
          bookings: { $sum: 1 },
          guests: { $sum: "$guestCount" },
        },
      },
      { $sort: { bookings: -1, guests: -1 } },
      { $limit: 5 },
    ],
  };
  if (withManagers) {
    facets.perManager = [
      {
        $group: {
          _id: "$managerId",
          bookings: { $sum: 1 },
          completed: { $sum: { $cond: [{ $eq: ["$status", "completed"] }, 1, 0] } },
        },
      },
      { $sort: { bookings: -1 } },
      { $limit: 8 },
      { $lookup: { from: "user", localField: "_id", foreignField: "_id", pipeline: [{ $project: { name: 1 } }], as: "manager" } },
      { $lookup: { from: "managerProfiles", localField: "_id", foreignField: "userId", pipeline: [{ $project: { businessName: 1 } }], as: "business" } },
      {
        $project: {
          bookings: 1,
          completed: 1,
          name: { $ifNull: [{ $first: "$business.businessName" }, { $first: "$manager.name" }] },
        },
      },
    ];
  }
  const [result] = await getDB().collection("bookings").aggregate([{ $match: scope }, { $facet: facets }]).toArray();
  const count = (statuses: string[]) =>
    result.byStatus.filter((s: Document) => statuses.includes(s._id)).reduce((n: number, s: Document) => n + s.count, 0);
  return {
    total: result.byStatus.reduce((n: number, s: Document) => n + s.count, 0),
    pending: count(["pending"]),
    active: count(IN_PROGRESS),
    completed: count(["completed"]),
    closed: count(CLOSED),
    statusDistribution: ["pending", "confirmed", "preparation", "in_progress", "completed", "cancelled", "rejected"].map((status) => ({
      status,
      count: count([status]),
    })),
    awaiting: { count: result.awaiting[0]?.count ?? 0, amount: result.awaiting[0]?.amount ?? 0 },
    popularPackages: result.popular.map((p: Document) => ({ packageId: p._id, name: p.name, bookings: p.bookings, guests: p.guests })),
    perManager: withManagers
      ? result.perManager.map((m: Document) => ({ managerId: m._id, name: m.name ?? "Unknown", bookings: m.bookings, completed: m.completed }))
      : undefined,
  };
}

async function paidTotals(scope: Document) {
  const [row] = await getDB()
    .collection("transactions")
    .aggregate([{ $match: { ...scope, status: "paid" } }, { $group: { _id: null, amount: { $sum: "$amount" }, count: { $sum: 1 } } }])
    .toArray();
  return { amount: row?.amount ?? 0, count: row?.count ?? 0 };
}

const recentProjection = {
  packageSnapshot: { name: 1, image: 1 },
  eventType: 1,
  eventDate: 1,
  guestCount: 1,
  totalAmount: 1,
  status: 1,
  paymentStatus: 1,
  createdAt: 1,
  customerId: 1,
  managerId: 1,
};

async function recentBookings(scope: Document, extra: Document = {}, sort: Document = { createdAt: -1 }, limit = 5) {
  return getDB()
    .collection("bookings")
    .aggregate([
      { $match: { ...scope, ...extra } },
      { $sort: sort },
      { $limit: limit },
      { $lookup: { from: "user", localField: "customerId", foreignField: "_id", pipeline: [{ $project: { name: 1 } }], as: "customer" } },
      { $set: { customer: { $first: "$customer" } } },
      { $project: { ...recentProjection, customer: 1 } },
    ])
    .toArray();
}

// Everything an overview page needs in one request, shaped for the caller's role.
router.get("/overview", async (req, res) => {
  const user = req.user!;
  const scope = scopeFor(user);
  const db = getDB();

  if (user.role === "customer") {
    const [bookings, paid, recent] = await Promise.all([bookingFacets(scope, false), paidTotals(scope), recentBookings(scope)]);
    return res.json({
      success: true,
      data: {
        totals: {
          bookings: bookings.total,
          pending: bookings.pending,
          confirmed: bookings.active,
          completed: bookings.completed,
          amountPaid: paid.amount,
        },
        awaiting: bookings.awaiting,
        recent,
      },
    });
  }

  const today = new Date(`${new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(new Date())}T00:00:00Z`);

  if (user.role === "manager") {
    const [bookings, paid, revenue, packages, upcoming] = await Promise.all([
      bookingFacets(scope, false),
      paidTotals(scope),
      monthlyRevenue(scope),
      db.collection("packages").countDocuments({ managerId: scope.managerId, isDeleted: false }),
      recentBookings(scope, { status: { $in: IN_PROGRESS }, eventDate: { $gte: today } }, { eventDate: 1 }),
    ]);
    return res.json({
      success: true,
      data: {
        totals: {
          packages,
          bookingRequests: bookings.total,
          pending: bookings.pending,
          confirmed: bookings.active,
          completed: bookings.completed,
          revenue: paid.amount,
          successfulTransactions: paid.count,
        },
        awaiting: bookings.awaiting,
        monthlyRevenue: revenue,
        statusDistribution: bookings.statusDistribution,
        popularPackages: bookings.popularPackages,
        upcoming,
      },
    });
  }

  // Admin: the whole platform.
  const [bookings, paid, revenue, users, packages, recent] = await Promise.all([
    bookingFacets({}, true),
    paidTotals({}),
    monthlyRevenue({}),
    db
      .collection("user")
      .aggregate([{ $group: { _id: "$role", count: { $sum: 1 }, active: { $sum: { $cond: [{ $ne: ["$status", "inactive"] }, 1, 0] } } } }])
      .toArray(),
    db.collection("packages").countDocuments({ isDeleted: false }),
    recentBookings({}),
  ]);
  const role = (r: string) => users.find((u) => u._id === r) ?? { count: 0, active: 0 };
  res.json({
    success: true,
    data: {
      totals: {
        customers: role("customer").count,
        managers: role("manager").count,
        activeManagers: role("manager").active,
        packages,
        bookings: bookings.total,
        completed: bookings.completed,
        active: bookings.active,
        revenue: paid.amount,
        successfulTransactions: paid.count,
      },
      awaiting: bookings.awaiting,
      monthlyRevenue: revenue,
      statusDistribution: bookings.statusDistribution,
      popularPackages: bookings.popularPackages,
      perManager: bookings.perManager,
      recent,
    },
  });
});

export default router;
