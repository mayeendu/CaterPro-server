import { ObjectId } from "mongodb";
import type { z } from "zod";
import { ApiError } from "../middleware/errorHandler.js";

// Parses input with a zod schema. On failure, answers 400 with the first problem in plain words.
export function parse<T extends z.ZodType>(schema: T, data: unknown): z.infer<T> {
  const result = schema.safeParse(data);
  if (!result.success) {
    const issue = result.error.issues[0];
    const field = issue?.path.join(".");
    throw new ApiError(400, field ? `${field}: ${issue.message}` : (issue?.message ?? "Invalid request"));
  }
  return result.data;
}

// Turns a route id into an ObjectId, or answers 404 when it can't be one.
export function toObjectId(id: unknown, notFoundMessage = "Not found"): ObjectId {
  if (typeof id !== "string" || !ObjectId.isValid(id)) throw new ApiError(404, notFoundMessage);
  return new ObjectId(id);
}

// Makes user text safe to use inside a MongoDB regex.
export function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function isDuplicateKeyError(err: unknown): boolean {
  return typeof err === "object" && err !== null && (err as { code?: number }).code === 11000;
}
