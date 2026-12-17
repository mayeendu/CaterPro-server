import { Router } from "express";
import { ObjectId } from "mongodb";
import { getDB } from "../config/db.js";
import { requireRole, verifyToken } from "../middleware/auth.js";
import { parse } from "../utils/validate.js";
import { managerProfileSchema } from "../validation/admin.js";

const router = Router();
const profiles = () => getDB().collection("managerProfiles");

router.use(verifyToken, requireRole("manager"));

// The signed-in manager's business profile, or null before they fill it in.
router.get("/me", async (req, res) => {
  const profile = await profiles().findOne({ userId: new ObjectId(req.user!.id) });
  res.json({ success: true, data: profile });
});

router.put("/me", async (req, res) => {
  const input = parse(managerProfileSchema, req.body);
  const userId = new ObjectId(req.user!.id);
  const now = new Date();
  const profile = await profiles().findOneAndUpdate(
    { userId },
    { $set: { ...input, image: input.image || null, updatedAt: now }, $setOnInsert: { userId, createdAt: now } },
    { upsert: true, returnDocument: "after" }
  );
  res.json({ success: true, data: profile });
});

export default router;
