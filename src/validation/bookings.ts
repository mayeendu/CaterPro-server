import { ObjectId } from "mongodb";
import { z } from "zod";
import { BOOKING_STATUSES, EVENT_TYPES, ISSUE_REASONS, PAYMENT_STATUSES } from "../constants/bookings.js";
import { addDays, isValidDay, todayInDhaka } from "../utils/dates.js";

export const MAX_GUESTS = 5000;
export const MIN_DAYS_AHEAD = 1;
export const MAX_DAYS_AHEAD = 365;

const day = z.string().refine(isValidDay, "Use a real date in YYYY-MM-DD format");

// Fields a customer sends. There is no amount: the server works it out from the package.
export const createBookingSchema = z.object({
  packageId: z.string({ error: "Package is required" }).refine(ObjectId.isValid, "Package not found"),
  eventType: z.enum(EVENT_TYPES, { error: "Pick an event type" }),
  eventDate: day.superRefine((value, ctx) => {
    if (!isValidDay(value)) return;
    const today = todayInDhaka();
    if (value < addDays(today, MIN_DAYS_AHEAD)) ctx.addIssue({ code: "custom", message: "Pick a date from tomorrow onwards" });
    if (value > addDays(today, MAX_DAYS_AHEAD)) ctx.addIssue({ code: "custom", message: "Pick a date within the next 12 months" });
  }),
  location: z.string({ error: "Location is required" }).trim().min(5, "Enter the full event address").max(200, "Location must be at most 200 characters"),
  guestCount: z
    .number({ error: "Guest count must be a number" })
    .int("Guest count must be a whole number")
    .min(1, "Guest count must be at least 1")
    .max(MAX_GUESTS, `Guest count must be at most ${MAX_GUESTS.toLocaleString("en-IN")}`),
  specialInstructions: z.string().trim().max(1000, "Special instructions must be at most 1000 characters").optional(),
});

export const statusUpdateSchema = z.object({
  status: z.enum(BOOKING_STATUSES, { error: "Unknown status" }),
  note: z.string().trim().max(300, "Note must be at most 300 characters").optional(),
});

export const cancelSchema = z.object({
  reason: z.string().trim().max(300, "Reason must be at most 300 characters").optional(),
});

const statusList = z
  .string()
  .optional()
  .transform((v) => (v ? v.split(",").map((s) => s.trim()).filter(Boolean) : []))
  .pipe(z.array(z.enum(BOOKING_STATUSES, { error: "Unknown booking status" })));

export const bookingListQuery = z
  .object({
    status: statusList,
    paymentStatus: z.union([z.enum(PAYMENT_STATUSES), z.literal("")]).optional(),
    awaitingPayment: z.enum(["true", "false"]).optional(),
    issues: z.enum(["open", "any"]).optional(),
    search: z.string().trim().max(80).optional(),
    manager: z.union([z.string().refine(ObjectId.isValid, "Manager is not valid"), z.literal("")]).optional(),
    from: z.union([day, z.literal("")]).optional(),
    to: z.union([day, z.literal("")]).optional(),
    sort: z.enum(["newest", "event_asc", "event_desc"]).default("newest"),
    page: z.coerce.number().int().min(1).max(1000).default(1),
    limit: z.coerce.number().int().min(1).max(50).default(10),
  })
  .refine((q) => !q.from || !q.to || q.from <= q.to, { message: "Start date can't be after end date", path: ["from"] });

// A calendar view asks for one visible range, at most about six weeks (a month grid with padding days).
export const calendarQuery = z
  .object({ from: day, to: day })
  .refine((q) => q.from <= q.to, { message: "'from' must be on or before 'to'", path: ["to"] })
  .refine((q) => q.to <= addDays(q.from, 45), { message: "Ask for at most 45 days at a time", path: ["to"] });

export const reportIssueSchema = z.object({
  reason: z.enum(ISSUE_REASONS, { error: "Pick what went wrong" }),
  message: z
    .string({ error: "Describe the problem" })
    .trim()
    .min(10, "Describe the problem in at least 10 characters")
    .max(1000, "Keep the description under 1000 characters"),
});

export const resolveIssueSchema = z.object({
  resolution: z
    .string({ error: "Write what was done" })
    .trim()
    .min(5, "Write what was done in at least 5 characters")
    .max(500, "Keep the note under 500 characters"),
});
