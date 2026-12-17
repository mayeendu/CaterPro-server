import { Router } from "express";
import { ObjectId } from "mongodb";
import { getDB } from "../config/db.js";
import { ACTIVE_MANAGER_STAGES, PACKAGE_CARD_STAGES, PUBLIC_PACKAGE_MATCH } from "../constants/filters.js";
import { requireRole, verifyToken } from "../middleware/auth.js";
import { ApiError } from "../middleware/errorHandler.js";
import { isDuplicateKeyError, toObjectId } from "../utils/validate.js";

// Customers save packages to look at later. One entry per customer and package.
const router = Router();
const wishlists = () => getDB().collection("wishlists");
const MAX_SAVED = 100;

router.use(verifyToken, requireRole("customer"));

// Saved packages, newest first. Packages that can no longer be booked stay listed, marked unavailable.
router.get("/", async (req, res) => {
  const userId = new ObjectId(req.user!.id);
  const items = await wishlists()
    .aggregate([
      { $match: { userId } },
      { $sort: { createdAt: -1 } },
      {
        $lookup: {
          from: "packages",
          localField: "packageId",
          foreignField: "_id",
          pipeline: [
            { $match: { isDeleted: false } },
            { $lookup: { from: "user", localField: "managerId", foreignField: "_id", pipeline: [{ $project: { status: 1 } }], as: "_mgr" } },
            { $set: { _managerActive: { $ne: [{ $first: "$_mgr.status" }, "inactive"] } } },
            ...PACKAGE_CARD_STAGES.map((stage) =>
              stage.$project ? { $project: { ...stage.$project, _managerActive: 1 } } : stage
            ),
          ],
          as: "package",
        },
      },
      { $set: { package: { $first: "$package" } } },
      { $match: { package: { $exists: true } } },
      {
        $project: {
          _id: 0,
          savedAt: "$createdAt",
          package: 1,
          available: {
            $and: ["$package.isAvailable", { $not: ["$package.hiddenByAdmin"] }, "$package._managerActive"],
          },
        },
      },
      { $project: { "package._managerActive": 0, "package.hiddenByAdmin": 0 } },
    ])
    .toArray();
  res.json({ success: true, data: items });
});

// Just the ids, so package cards can show which ones are saved.
router.get("/ids", async (req, res) => {
  const ids = await wishlists()
    .find({ userId: new ObjectId(req.user!.id) }, { projection: { _id: 0, packageId: 1 } })
    .toArray();
  res.json({ success: true, data: ids.map((d) => d.packageId) });
});

// Saving twice is fine: the second call changes nothing.
router.put("/:packageId", async (req, res) => {
  const userId = new ObjectId(req.user!.id);
  const packageId = toObjectId(req.params.packageId, "Package not found");
  const [pkg] = await getDB()
    .collection("packages")
    .aggregate([{ $match: { _id: packageId, ...PUBLIC_PACKAGE_MATCH } }, ...ACTIVE_MANAGER_STAGES, { $project: { _id: 1 } }])
    .toArray();
  if (!pkg) throw new ApiError(404, "Package not found");
  if ((await wishlists().countDocuments({ userId })) >= MAX_SAVED) {
    throw new ApiError(409, `You can save up to ${MAX_SAVED} packages. Remove some to save more.`);
  }
  try {
    await wishlists().updateOne({ userId, packageId }, { $setOnInsert: { userId, packageId, createdAt: new Date() } }, { upsert: true });
  } catch (err) {
    // Two saves at the same moment: the unique index keeps one, which is what we want.
    if (!isDuplicateKeyError(err)) throw err;
  }
  res.json({ success: true, data: { packageId, saved: true } });
});

router.delete("/:packageId", async (req, res) => {
  const packageId = toObjectId(req.params.packageId, "Package not found");
  await wishlists().deleteOne({ userId: new ObjectId(req.user!.id), packageId });
  res.json({ success: true, data: { packageId, saved: false } });
});

export default router;
