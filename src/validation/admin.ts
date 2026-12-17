import { ObjectId } from "mongodb";
import { z } from "zod";

export const PHONE_REGEX = /^\+?[0-9\s-]{7,15}$/;

export const userListQuery = z.object({
  role: z.enum(["customer", "manager", "admin"], { error: "Unknown role" }).optional(),
  status: z.enum(["active", "inactive"], { error: "Unknown status" }).optional(),
  search: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(10),
});

export const userStatusSchema = z.object({
  status: z.enum(["active", "inactive"], { error: "Status must be active or inactive" }),
});

// The brief lets admins turn customers into managers or admins.
export const userRoleSchema = z.object({
  role: z.enum(["manager", "admin"], { error: "Role must be manager or admin" }),
});

const optionalUrl = z.union([z.literal(""), z.httpUrl("Enter a valid image URL")]).optional();

export const managerProfileSchema = z.object({
  businessName: z.string({ error: "Business name is required" }).trim().min(2, "Business name must be at least 2 characters").max(80, "Business name must be at most 80 characters"),
  description: z.string().trim().max(1000, "Description must be at most 1000 characters").optional().default(""),
  phone: z.string({ error: "Contact number is required" }).trim().regex(PHONE_REGEX, "Enter a valid phone number"),
  address: z.string({ error: "Address is required" }).trim().min(5, "Enter the full business address").max(200, "Address must be at most 200 characters"),
  image: optionalUrl,
});

export const objectIdParam = (message: string) => z.string().refine(ObjectId.isValid, message);
