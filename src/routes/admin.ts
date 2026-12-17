import { Router } from "express";
import { ObjectId, type Document } from "mongodb";
import { getDB } from "../config/db.js";
import { requireRole, verifyToken } from "../middleware/auth.js";
import { ApiError } from "../middleware/errorHandler.js";
import { notify } from "../services/notifications.js";
import { escapeRegex, parse, toObjectId } from "../utils/validate.js";
import { userListQuery, userRoleSchema, userStatusSchema } from "../validation/admin.js";

const router = Router();
const users = () => getDB().collection("user");
const NOT_FOUND = "User not found";

router.use(verifyToken, requireRole("admin"));

const countLookup = (from: string, localField: string, foreignField: string, as: string, match: Document = {}): Document => ({
  $lookup: {
    from,
    let: { id: `$${localField}` },
    pipeline: [{ $match: { $expr: { $eq: [`$${foreignField}`, "$$id"] }, ...match } }, { $count: "n" }],
    as,
  },
});

const userFields = { name: 1, email: 1, role: 1, status: 1, image: 1, phone: 1, createdAt: 1 };

// Users by role with the numbers an admin scans for: packages and bookings for managers, bookings for customers.
router.get("/users", async (req, res) => {
  const q = parse(userListQuery, req.query);
  const match: Document = {};
  if (q.role) match.role = q.role;
  if (q.status) match.status = q.status === "active" ? { $ne: "inactive" } : "inactive";
  if (q.search) {
    const regex = { $regex: escapeRegex(q.search), $options: "i" };
    match.$or = [{ name: regex }, { email: regex }];
  }

  const [result] = await users()
    .aggregate([
      { $match: match },
      { $sort: { createdAt: -1, _id: -1 } },
      {
        $facet: {
          items: [
            { $skip: (q.page - 1) * q.limit },
            { $limit: q.limit },
            { $project: userFields },
            countLookup("packages", "_id", "managerId", "packages", { isDeleted: false }),
            countLookup("bookings", "_id", "managerId", "managerBookings"),
            countLookup("bookings", "_id", "customerId", "customerBookings"),
            { $lookup: { from: "managerProfiles", localField: "_id", foreignField: "userId", pipeline: [{ $project: { businessName: 1 } }], as: "business" } },
            {
              $set: {
                status: { $ifNull: ["$status", "active"] },
                packageCount: { $ifNull: [{ $first: "$packages.n" }, 0] },
                bookingCount: {
                  $cond: [
                    { $eq: ["$role", "manager"] },
                    { $ifNull: [{ $first: "$managerBookings.n" }, 0] },
                    { $ifNull: [{ $first: "$customerBookings.n" }, 0] },
                  ],
                },
                businessName: { $first: "$business.businessName" },
              },
            },
            { $project: { packages: 0, managerBookings: 0, customerBookings: 0, business: 0 } },
          ],
          total: [{ $count: "n" }],
        },
      },
    ])
    .toArray();
  const total = result?.total[0]?.n ?? 0;
  res.json({
    success: true,
    data: { items: result?.items ?? [], total, page: q.page, limit: q.limit, totalPages: Math.max(1, Math.ceil(total / q.limit)) },
  });
});

// One user with their business profile, booking and money figures, packages (managers) and recent bookings.
router.get("/users/:id", async (req, res) => {
  const _id = toObjectId(req.params.id, NOT_FOUND);
  const user = await users().findOne({ _id }, { projection: userFields });
  if (!user) throw new ApiError(404, NOT_FOUND);
  const db = getDB();
  const isManager = user.role === "manager";
  const field = isManager ? "managerId" : "customerId";

  const [business, statusRows, money, packages, recent] = await Promise.all([
    isManager ? db.collection("managerProfiles").findOne({ userId: _id }, { projection: { userId: 0 } }) : null,
    db.collection("bookings").aggregate([{ $match: { [field]: _id } }, { $group: { _id: "$status", count: { $sum: 1 } } }]).toArray(),
    db
      .collection("transactions")
      .aggregate([{ $match: { [field]: _id, status: "paid" } }, { $group: { _id: null, amount: { $sum: "$amount" }, count: { $sum: 1 } } }])
      .toArray(),
    isManager
      ? db
          .collection("packages")
          .find({ managerId: _id, isDeleted: false }, { projection: { name: 1, pricePerPerson: 1, isAvailable: 1, hiddenByAdmin: 1, images: { $slice: 1 } } })
          .sort({ updatedAt: -1 })
          .limit(20)
          .toArray()
      : [],
    db
      .collection("bookings")
      .aggregate([
        { $match: { [field]: _id } },
        { $sort: { createdAt: -1 } },
        { $limit: 6 },
        { $lookup: { from: "user", localField: isManager ? "customerId" : "managerId", foreignField: "_id", pipeline: [{ $project: { name: 1 } }], as: "other" } },
        {
          $project: {
            packageName: "$packageSnapshot.name",
            eventDate: 1,
            totalAmount: 1,
            status: 1,
            paymentStatus: 1,
            otherName: { $first: "$other.name" },
          },
        },
      ])
      .toArray(),
  ]);

  res.json({
    success: true,
    data: {
      ...user,
      status: user.status ?? "active",
      business,
      bookingsByStatus: Object.fromEntries(statusRows.map((r) => [r._id, r.count])),
      bookingTotal: statusRows.reduce((n, r) => n + r.count, 0),
      paid: { amount: money[0]?.amount ?? 0, count: money[0]?.count ?? 0 },
      packages,
      recentBookings: recent,
    },
  });
});

// Activate or deactivate a customer or manager. A deactivated user is signed out everywhere and can't sign in again;
// a deactivated manager's packages disappear from the public catalogue.
router.patch("/users/:id/status", async (req, res) => {
  const _id = toObjectId(req.params.id, NOT_FOUND);
  const { status } = parse(userStatusSchema, req.body);
  if (String(_id) === req.user!.id) throw new ApiError(400, "You can't change your own account status");
  const target = await users().findOne({ _id }, { projection: { role: 1, name: 1 } });
  if (!target) throw new ApiError(404, NOT_FOUND);
  if (target.role === "admin") throw new ApiError(403, "Admin accounts can't be deactivated here");

  await users().updateOne({ _id }, { $set: { status, updatedAt: new Date() } });
  if (status === "inactive") {
    // BetterAuth's Mongo adapter stores userId as an ObjectId; clear string ids too in case of older rows.
    await getDB().collection("session").deleteMany({ userId: { $in: [_id, String(_id)] } });
  }
  res.json({ success: true, data: { _id, status } });
});

// Promote a customer to manager (authorising a caterer) or admin. Changing other roles isn't part of the brief.
router.patch("/users/:id/role", async (req, res) => {
  const _id = toObjectId(req.params.id, NOT_FOUND);
  const { role } = parse(userRoleSchema, req.body);
  if (String(_id) === req.user!.id) throw new ApiError(400, "You can't change your own role");
  const result = await users().findOneAndUpdate(
    { _id, role: "customer" },
    { $set: { role, updatedAt: new Date() } },
    { projection: { name: 1 } }
  );
  if (!result) {
    const exists = await users().countDocuments({ _id }, { limit: 1 });
    throw exists ? new ApiError(409, "Only customer accounts can be given a new role") : new ApiError(404, NOT_FOUND);
  }
  await notify([_id], {
    type: "role_changed",
    title: role === "manager" ? "You're now a catering manager" : "You're now an admin",
    message:
      role === "manager"
        ? "Your account can now create catering packages. Add your business details to get started."
        : "Your account now has admin access to CaterPro.",
    link: role === "manager" ? "/dashboard/manager/profile" : "/dashboard/admin",
  });
  res.json({ success: true, data: { _id, role } });
});

export default router;
