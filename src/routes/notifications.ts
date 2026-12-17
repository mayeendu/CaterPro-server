import { Router } from "express";
import { ObjectId } from "mongodb";
import { z } from "zod";
import { getDB } from "../config/db.js";
import { verifyToken } from "../middleware/auth.js";
import { ApiError } from "../middleware/errorHandler.js";
import { parse, toObjectId } from "../utils/validate.js";

const router = Router();
const notifications = () => getDB().collection("notifications");

router.use(verifyToken);

// The signed-in user's latest notifications and how many are unread.
router.get("/", async (req, res) => {
  const { limit } = parse(z.object({ limit: z.coerce.number().int().min(1).max(50).default(15) }), req.query);
  const userId = new ObjectId(req.user!.id);
  const [items, unread] = await Promise.all([
    notifications().find({ userId }).sort({ createdAt: -1 }).limit(limit).toArray(),
    notifications().countDocuments({ userId, read: false }),
  ]);
  res.json({ success: true, data: { items, unread } });
});

router.patch("/read-all", async (req, res) => {
  const { modifiedCount } = await notifications().updateMany(
    { userId: new ObjectId(req.user!.id), read: false },
    { $set: { read: true } }
  );
  res.json({ success: true, data: { updated: modifiedCount } });
});

router.patch("/:id/read", async (req, res) => {
  const { matchedCount } = await notifications().updateOne(
    { _id: toObjectId(req.params.id, "Notification not found"), userId: new ObjectId(req.user!.id) },
    { $set: { read: true } }
  );
  if (!matchedCount) throw new ApiError(404, "Notification not found");
  res.json({ success: true });
});

export default router;
