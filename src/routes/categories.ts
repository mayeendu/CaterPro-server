import { Router } from "express";
import { getDB } from "../config/db.js";
import { ACTIVE_MANAGER_STAGES, PUBLIC_PACKAGE_MATCH } from "../constants/filters.js";
import { requireRole, verifyToken } from "../middleware/auth.js";
import { ApiError } from "../middleware/errorHandler.js";
import { categorySchema } from "../validation/catalog.js";
import { isDuplicateKeyError, parse, toObjectId } from "../utils/validate.js";

const router = Router();
const categories = () => getDB().collection("categories");
const DUPLICATE = "A category with this name already exists";

// Public: every category, with how many public packages it has.
router.get("/", async (_req, res) => {
  const data = await categories()
    .aggregate([
      { $sort: { name: 1 } },
      {
        $lookup: {
          from: "packages",
          let: { id: "$_id" },
          pipeline: [
            { $match: { $expr: { $eq: ["$categoryId", "$$id"] }, ...PUBLIC_PACKAGE_MATCH } },
            ...ACTIVE_MANAGER_STAGES,
            { $count: "n" },
          ],
          as: "counts",
        },
      },
      {
        $project: {
          name: 1,
          description: 1,
          icon: 1,
          image: 1,
          packageCount: { $ifNull: [{ $first: "$counts.n" }, 0] },
        },
      },
    ])
    .toArray();
  res.json({ success: true, data });
});

router.get("/:id", async (req, res) => {
  const category = await categories().findOne({ _id: toObjectId(req.params.id, "Category not found") });
  if (!category) throw new ApiError(404, "Category not found");
  res.json({ success: true, data: category });
});

router.post("/", verifyToken, requireRole("admin"), async (req, res) => {
  const input = parse(categorySchema, req.body);
  const now = new Date();
  const doc = { ...input, image: input.image || null, createdAt: now, updatedAt: now };
  try {
    const { insertedId } = await categories().insertOne(doc);
    res.status(201).json({ success: true, data: { _id: insertedId, ...doc } });
  } catch (err) {
    if (isDuplicateKeyError(err)) throw new ApiError(409, DUPLICATE);
    throw err;
  }
});

router.patch("/:id", verifyToken, requireRole("admin"), async (req, res) => {
  const _id = toObjectId(req.params.id, "Category not found");
  const input = parse(categorySchema, req.body);
  try {
    const updated = await categories().findOneAndUpdate(
      { _id },
      { $set: { ...input, image: input.image || null, updatedAt: new Date() } },
      { returnDocument: "after" }
    );
    if (!updated) throw new ApiError(404, "Category not found");
    res.json({ success: true, data: updated });
  } catch (err) {
    if (isDuplicateKeyError(err)) throw new ApiError(409, DUPLICATE);
    throw err;
  }
});

// A category in use can't be deleted, so no package is left without one.
router.delete("/:id", verifyToken, requireRole("admin"), async (req, res) => {
  const _id = toObjectId(req.params.id, "Category not found");
  const inUse = await getDB().collection("packages").countDocuments({ categoryId: _id, isDeleted: false });
  if (inUse > 0) {
    throw new ApiError(
      409,
      `This category is used by ${inUse} package${inUse === 1 ? "" : "s"}. Move or delete them first.`
    );
  }
  const { deletedCount } = await categories().deleteOne({ _id });
  if (!deletedCount) throw new ApiError(404, "Category not found");
  res.json({ success: true, message: "Category deleted" });
});

export default router;
