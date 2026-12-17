import { Router } from "express";
import { ObjectId, type Document } from "mongodb";
import { getDB } from "../config/db.js";
import { PUBLIC_PACKAGE_MATCH } from "../constants/filters.js";
import { optionalAuth, requireRole, verifyToken, type AuthUser } from "../middleware/auth.js";
import { ApiError } from "../middleware/errorHandler.js";
import { managePackageQuery, packageSchema, publicPackageQuery } from "../validation/catalog.js";
import { escapeRegex, parse, toObjectId } from "../utils/validate.js";
import { z } from "zod";

const router = Router();
const packages = () => getDB().collection("packages");
const NOT_FOUND = "Package not found";

// Fields a package card needs, plus its category and manager.
const cardStages: Document[] = [
  { $lookup: { from: "categories", localField: "categoryId", foreignField: "_id", as: "category" } },
  {
    $project: {
      name: 1,
      description: 1,
      image: { $first: "$images" },
      pricePerPerson: 1,
      minGuests: 1,
      isAvailable: 1,
      hiddenByAdmin: 1,
      menuCount: { $size: "$menuItems" },
      category: { $let: { vars: { c: { $first: "$category" } }, in: { _id: "$$c._id", name: "$$c.name", icon: "$$c.icon" } } },
      manager: 1,
      createdAt: 1,
      updatedAt: 1,
    },
  },
];

// Joins the manager's name and status; used to drop packages of deactivated managers.
const managerLookup: Document[] = [
  {
    $lookup: {
      from: "user",
      localField: "managerId",
      foreignField: "_id",
      pipeline: [{ $project: { name: 1, status: 1 } }],
      as: "manager",
    },
  },
  { $set: { manager: { $first: "$manager" } } },
];

// Runs one query for a page of results and the total count.
async function paginate(match: Document, sort: Document, page: number, limit: number, extra: Document[] = []) {
  const [result] = await packages()
    .aggregate([
      { $match: match },
      ...managerLookup,
      ...extra,
      {
        $facet: {
          items: [{ $sort: sort }, { $skip: (page - 1) * limit }, { $limit: limit }, ...cardStages],
          total: [{ $count: "n" }],
        },
      },
    ])
    .toArray();
  const total: number = result?.total[0]?.n ?? 0;
  return { items: result?.items ?? [], total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) };
}

function nameFilter(search?: string) {
  return search ? { name: { $regex: escapeRegex(search), $options: "i" } } : {};
}

// Public catalogue: search by name, filter by category and price, sort by price, paginate.
router.get("/", async (req, res) => {
  const q = parse(publicPackageQuery, req.query);
  const match: Document = { ...PUBLIC_PACKAGE_MATCH, ...nameFilter(q.search) };
  if (q.category) match.categoryId = new ObjectId(q.category);
  if (q.minPrice !== undefined || q.maxPrice !== undefined) {
    match.pricePerPerson = {
      ...(q.minPrice !== undefined && { $gte: q.minPrice }),
      ...(q.maxPrice !== undefined && { $lte: q.maxPrice }),
    };
  }
  const sort =
    q.sort === "price_asc"
      ? { pricePerPerson: 1, _id: 1 }
      : q.sort === "price_desc"
        ? { pricePerPerson: -1, _id: 1 }
        : { createdAt: -1, _id: 1 };

  const data = await paginate(match, sort, q.page, q.limit, [{ $match: { "manager.status": { $ne: "inactive" } } }]);
  res.json({ success: true, data });
});

// Home page: the most booked public packages (cancelled and rejected requests don't count), newest first on a tie.
router.get("/featured", async (_req, res) => {
  const items = await packages()
    .aggregate([
      { $match: PUBLIC_PACKAGE_MATCH },
      ...managerLookup,
      { $match: { "manager.status": { $ne: "inactive" } } },
      {
        $lookup: {
          from: "bookings",
          localField: "_id",
          foreignField: "packageId",
          pipeline: [{ $match: { status: { $nin: ["cancelled", "rejected"] } } }, { $count: "n" }],
          as: "booked",
        },
      },
      { $set: { bookingCount: { $ifNull: [{ $first: "$booked.n" }, 0] } } },
      { $sort: { bookingCount: -1, createdAt: -1, _id: 1 } },
      { $limit: 6 },
      ...cardStages,
    ])
    .toArray();
  res.json({ success: true, data: items });
});

// Dashboard list: managers see their own packages, admins see everyone's (hidden ones included).
router.get("/manage", verifyToken, requireRole("manager", "admin"), async (req, res) => {
  const q = parse(managePackageQuery, req.query);
  const match: Document = { isDeleted: false, ...nameFilter(q.search) };
  if (req.user!.role === "manager") match.managerId = new ObjectId(req.user!.id);
  else if (q.manager) match.managerId = new ObjectId(q.manager);
  if (q.category) match.categoryId = new ObjectId(q.category);
  if (q.status === "available") Object.assign(match, { isAvailable: true, hiddenByAdmin: false });
  if (q.status === "unavailable") match.isAvailable = false;
  if (q.status === "hidden") match.hiddenByAdmin = true;

  const data = await paginate(match, { updatedAt: -1, _id: 1 }, q.page, q.limit);
  res.json({ success: true, data });
});

// Full details. Anyone sees public packages; the owner and admins also see unavailable or hidden ones.
router.get("/:id", optionalAuth, async (req, res) => {
  const _id = toObjectId(req.params.id, NOT_FOUND);
  const [pkg] = await packages()
    .aggregate([
      { $match: { _id, isDeleted: false } },
      { $lookup: { from: "categories", localField: "categoryId", foreignField: "_id", as: "category" } },
      {
        $lookup: {
          from: "user",
          localField: "managerId",
          foreignField: "_id",
          pipeline: [{ $project: { name: 1, image: 1, status: 1, createdAt: 1 } }],
          as: "manager",
        },
      },
      { $lookup: { from: "managerProfiles", localField: "managerId", foreignField: "userId", as: "business" } },
      {
        $set: {
          category: { $first: "$category" },
          manager: { $first: "$manager" },
          business: {
            $let: {
              vars: { b: { $first: "$business" } },
              in: {
                businessName: "$$b.businessName",
                description: "$$b.description",
                phone: "$$b.phone",
                address: "$$b.address",
                image: "$$b.image",
              },
            },
          },
        },
      },
    ])
    .toArray();
  if (!pkg) throw new ApiError(404, NOT_FOUND);

  const user = req.user;
  const isOwner = user?.role === "manager" && pkg.managerId.equals(new ObjectId(user.id));
  const canSeeAll = isOwner || user?.role === "admin";
  const isPublic = pkg.isAvailable && !pkg.hiddenByAdmin && pkg.manager?.status !== "inactive";
  if (!isPublic && !canSeeAll) throw new ApiError(404, NOT_FOUND);

  const [rating] = await getDB()
    .collection("reviews")
    .aggregate([{ $match: { packageId: _id } }, { $group: { _id: null, average: { $avg: "$rating" }, count: { $sum: 1 } } }])
    .toArray();
  res.json({
    success: true,
    data: { ...pkg, isPublic, rating: { average: rating ? Math.round(rating.average * 10) / 10 : null, count: rating?.count ?? 0 } },
  });
});

async function assertCategoryExists(categoryId: string) {
  const exists = await getDB().collection("categories").countDocuments({ _id: new ObjectId(categoryId) }, { limit: 1 });
  if (!exists) throw new ApiError(400, "categoryId: Category not found");
}

function packageFields(input: z.infer<typeof packageSchema>) {
  return {
    name: input.name,
    description: input.description,
    categoryId: new ObjectId(input.categoryId),
    images: input.images,
    pricePerPerson: input.pricePerPerson,
    minGuests: input.minGuests,
    additionalInfo: input.additionalInfo ?? "",
    menuItems: input.menuItems.map((item) => ({
      id: new ObjectId().toHexString(),
      name: item.name,
      description: item.description,
      foodCategory: item.foodCategory,
      image: item.image || null,
    })),
  };
}

// Finds a package the user may change: managers only their own, admins any.
async function findEditable(id: unknown, user: AuthUser) {
  const _id = toObjectId(id, NOT_FOUND);
  const filter: Document = { _id, isDeleted: false };
  if (user.role === "manager") filter.managerId = new ObjectId(user.id);
  const pkg = await packages().findOne(filter);
  if (!pkg) throw new ApiError(404, NOT_FOUND);
  return pkg;
}

router.post("/", verifyToken, requireRole("manager"), async (req, res) => {
  const input = parse(packageSchema, req.body);
  await assertCategoryExists(input.categoryId);
  const now = new Date();
  const doc = {
    ...packageFields(input),
    managerId: new ObjectId(req.user!.id),
    isAvailable: input.isAvailable ?? true,
    hiddenByAdmin: false,
    isDeleted: false,
    createdAt: now,
    updatedAt: now,
  };
  const { insertedId } = await packages().insertOne(doc);
  res.status(201).json({ success: true, data: { _id: insertedId, ...doc } });
});

// Bookings keep a snapshot of the package, so editing it never changes past bookings.
router.patch("/:id", verifyToken, requireRole("manager", "admin"), async (req, res) => {
  const pkg = await findEditable(req.params.id, req.user!);
  const input = parse(packageSchema, req.body);
  await assertCategoryExists(input.categoryId);
  const update: Document = { ...packageFields(input), updatedAt: new Date() };
  if (input.isAvailable !== undefined) update.isAvailable = input.isAvailable;
  const updated = await packages().findOneAndUpdate({ _id: pkg._id }, { $set: update }, { returnDocument: "after" });
  res.json({ success: true, data: updated });
});

// Manager (or admin) turns a package on or off for booking.
router.patch("/:id/availability", verifyToken, requireRole("manager", "admin"), async (req, res) => {
  const pkg = await findEditable(req.params.id, req.user!);
  const { isAvailable } = parse(z.object({ isAvailable: z.boolean() }), req.body);
  await packages().updateOne({ _id: pkg._id }, { $set: { isAvailable, updatedAt: new Date() } });
  res.json({ success: true, data: { _id: pkg._id, isAvailable } });
});

// Admin moderation: hides a package from the public whatever its manager sets.
router.patch("/:id/visibility", verifyToken, requireRole("admin"), async (req, res) => {
  const pkg = await findEditable(req.params.id, req.user!);
  const { hiddenByAdmin } = parse(z.object({ hiddenByAdmin: z.boolean() }), req.body);
  await packages().updateOne({ _id: pkg._id }, { $set: { hiddenByAdmin, updatedAt: new Date() } });
  res.json({ success: true, data: { _id: pkg._id, hiddenByAdmin } });
});

// Soft delete: the package disappears everywhere, but bookings that reference it keep their history.
router.delete("/:id", verifyToken, requireRole("manager", "admin"), async (req, res) => {
  const pkg = await findEditable(req.params.id, req.user!);
  await packages().updateOne(
    { _id: pkg._id },
    { $set: { isDeleted: true, deletedAt: new Date(), deletedBy: new ObjectId(req.user!.id) } }
  );
  res.json({ success: true, message: "Package deleted" });
});

export default router;
