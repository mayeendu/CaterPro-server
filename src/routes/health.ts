import { Router } from "express";
import { getDB } from "../config/db.js";

const router = Router();

router.get("/", async (_req, res) => {
  await getDB().command({ ping: 1 });
  res.json({ success: true, message: "CaterPro API is running", db: "connected" });
});

export default router;
