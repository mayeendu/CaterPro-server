import { Router } from "express";
import multer from "multer";
import { env } from "../config/env.js";
import { verifyToken } from "../middleware/auth.js";
import { ApiError } from "../middleware/errorHandler.js";

const router = Router();
const ALLOWED = ["image/jpeg", "image/png", "image/webp", "image/gif"];

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 2 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => {
    if (ALLOWED.includes(file.mimetype)) cb(null, true);
    else cb(new ApiError(400, "Upload a JPG, PNG, WebP or GIF image"));
  },
});

// Signed-in users upload an image here; the server sends it to ImgBB so the API key stays private.
router.post("/image", verifyToken, upload.single("image"), async (req, res) => {
  if (!env.imgbbApiKey) throw new ApiError(503, "Image upload isn't set up. Paste an image URL instead.");
  if (!req.file) throw new ApiError(400, "Choose an image to upload");

  const body = new FormData();
  body.append("image", req.file.buffer.toString("base64"));
  const response = await fetch(`https://api.imgbb.com/1/upload?key=${encodeURIComponent(env.imgbbApiKey)}`, {
    method: "POST",
    body,
    signal: AbortSignal.timeout(20_000),
  }).catch(() => null);
  const json = (await response?.json().catch(() => null)) as { data?: { display_url?: string; url?: string } } | null;
  const url = json?.data?.display_url ?? json?.data?.url;
  if (!response?.ok || !url) throw new ApiError(502, "The image host didn't accept the upload. Try again.");

  res.status(201).json({ success: true, data: { url } });
});

export default router;
