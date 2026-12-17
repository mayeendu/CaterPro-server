import type { RequestHandler } from "express";
import { ApiError } from "./errorHandler.js";

// Small in-memory limiter: enough for one server instance. Counts requests per IP in a sliding window.
export function rateLimit({ windowMs, max, message }: { windowMs: number; max: number; message: string }): RequestHandler {
  const hits = new Map<string, number[]>();
  setInterval(() => {
    const cutoff = Date.now() - windowMs;
    for (const [key, times] of hits) if (!times.some((t) => t > cutoff)) hits.delete(key);
  }, windowMs).unref();

  return (req, res, next) => {
    const key = req.ip ?? "unknown";
    const now = Date.now();
    const recent = (hits.get(key) ?? []).filter((t) => t > now - windowMs);
    if (recent.length >= max) {
      res.setHeader("Retry-After", String(Math.ceil((recent[0] + windowMs - now) / 1000)));
      return next(new ApiError(429, message));
    }
    recent.push(now);
    hits.set(key, recent);
    next();
  };
}
