import { ObjectId } from "mongodb";
import { z } from "zod";

const objectId = (label: string) => z.string().refine(ObjectId.isValid, `${label} is not valid`);

export const reviewSchema = z.object({
  bookingId: objectId("Booking"),
  rating: z.coerce.number().int("Pick a rating from 1 to 5").min(1, "Pick a rating from 1 to 5").max(5, "Pick a rating from 1 to 5"),
  comment: z
    .string()
    .trim()
    .min(10, "Tell us a little more (at least 10 characters)")
    .max(600, "Keep your review under 600 characters"),
});

export const packageReviewQuery = z.object({
  packageId: objectId("Package"),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(20).default(5),
});
