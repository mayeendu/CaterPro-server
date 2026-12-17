import { Router } from "express";
import { getDB } from "../config/db.js";
import { requireRole, verifyToken } from "../middleware/auth.js";

const router = Router();

// The signed-in user, as the API sees them.
router.get("/me", verifyToken, (req, res) => {
  res.json({ success: true, user: req.user });
});

// Admin only: list users, optionally by role.
router.get("/", verifyToken, requireRole("admin"), async (req, res) => {
  const role = typeof req.query.role === "string" ? req.query.role : undefined;
  const users = await getDB()
    .collection("user")
    .find(role ? { role } : {}, { projection: { name: 1, email: 1, role: 1, status: 1, image: 1, createdAt: 1 } })
    .sort({ createdAt: -1 })
    .limit(100)
    .toArray();
  res.json({ success: true, data: users });
});

export default router;
