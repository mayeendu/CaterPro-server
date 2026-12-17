import { ObjectId } from "mongodb";
import { z } from "zod";
import { CATEGORY_ICONS, FOOD_CATEGORIES, PACKAGE_SORTS } from "../constants/catalog.js";

const trimmed = (min: number, max: number, label: string) =>
  z
    .string({ error: `${label} is required` })
    .trim()
    .min(min, `${label} must be at least ${min} characters`)
    .max(max, `${label} must be at most ${max} characters`);

const imageUrl = z.httpUrl("Enter a valid image URL (http or https)").max(500);
const objectId = (label: string) =>
  z.string({ error: `${label} is required` }).refine(ObjectId.isValid, `${label} is not valid`);

export const categorySchema = z.object({
  name: trimmed(2, 50, "Name"),
  description: trimmed(10, 300, "Description"),
  icon: z.enum(CATEGORY_ICONS, { error: "Pick an icon" }),
  image: z.union([imageUrl, z.literal("")]).optional(),
});

export const menuItemSchema = z.object({
  name: trimmed(2, 60, "Item name"),
  description: trimmed(5, 200, "Item description"),
  foodCategory: z.enum(FOOD_CATEGORIES, { error: "Pick a food category" }),
  image: z.union([imageUrl, z.literal("")]).optional(),
});

export const packageSchema = z.object({
  name: trimmed(3, 80, "Package name"),
  description: trimmed(20, 1000, "Description"),
  categoryId: objectId("Category"),
  images: z.array(imageUrl).min(1, "Add at least one image").max(5, "Add at most 5 images"),
  pricePerPerson: z
    .number({ error: "Price per person must be a number" })
    .int("Price per person must be a whole number")
    .min(50, "Price per person must be at least 50 BDT")
    .max(100000, "Price per person must be at most 100,000 BDT"),
  minGuests: z
    .number({ error: "Minimum guests must be a number" })
    .int("Minimum guests must be a whole number")
    .min(1, "Minimum guests must be at least 1")
    .max(5000, "Minimum guests must be at most 5,000"),
  additionalInfo: z.string().trim().max(1000, "Additional information must be at most 1000 characters").optional(),
  isAvailable: z.boolean().optional(),
  menuItems: z
    .array(menuItemSchema)
    .min(1, "Add at least one menu item")
    .max(50, "A package can have at most 50 menu items"),
});

const page = z.coerce.number().int().min(1).max(1000).default(1);
const optionalNumber = z.preprocess(
  (v) => (v === "" || v === undefined ? undefined : v),
  z.coerce.number().min(0).optional()
);
const optionalText = z.string().trim().max(80).optional();

export const publicPackageQuery = z
  .object({
    search: optionalText,
    category: z.union([objectId("Category"), z.literal("")]).optional(),
    minPrice: optionalNumber,
    maxPrice: optionalNumber,
    sort: z.enum(PACKAGE_SORTS).default("newest"),
    page,
    limit: z.coerce.number().int().min(1).max(24).default(9),
  })
  .refine((q) => q.minPrice === undefined || q.maxPrice === undefined || q.minPrice <= q.maxPrice, {
    message: "Minimum price can't be more than maximum price",
    path: ["minPrice"],
  });

export const managePackageQuery = z.object({
  search: optionalText,
  category: z.union([objectId("Category"), z.literal("")]).optional(),
  status: z.enum(["all", "available", "unavailable", "hidden"]).default("all"),
  manager: z.union([objectId("Manager"), z.literal("")]).optional(),
  page,
  limit: z.coerce.number().int().min(1).max(50).default(10),
});
