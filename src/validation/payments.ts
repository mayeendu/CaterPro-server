import { ObjectId } from "mongodb";
import { z } from "zod";
import { TRANSACTION_STATUSES } from "../constants/payments.js";

const objectId = (message: string) => z.string({ error: message }).refine(ObjectId.isValid, message);

export const checkoutSchema = z.object({
  bookingId: objectId("Booking not found"),
});

export const verifySchema = z.object({
  sessionId: z
    .string({ error: "Payment session is missing" })
    .trim()
    .regex(/^cs_[A-Za-z0-9_]{6,250}$/, "Payment session is not valid"),
});

export const transactionListQuery = z.object({
  status: z.enum(TRANSACTION_STATUSES, { error: "Unknown transaction status" }).optional(),
  search: z.string().trim().max(100).optional(),
  manager: objectId("Manager not found").optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(10),
});
