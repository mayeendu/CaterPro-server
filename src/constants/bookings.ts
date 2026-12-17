export const BOOKING_STATUSES = [
  "pending",
  "rejected",
  "cancelled",
  "confirmed",
  "preparation",
  "in_progress",
  "completed",
] as const;
export type BookingStatus = (typeof BOOKING_STATUSES)[number];

export const PAYMENT_STATUSES = ["unpaid", "pending", "paid", "failed", "refunded"] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

export const EVENT_TYPES = [
  "Wedding",
  "Holud",
  "Walima",
  "Birthday",
  "Corporate",
  "Conference",
  "Family gathering",
  "Religious or Iftar",
  "Outdoor party",
  "Other",
] as const;

// What a manager may move a booking to, from each status. One step at a time, never backwards.
// "Paid" is not here on purpose: only payment verification can set it.
export const MANAGER_TRANSITIONS: Partial<Record<BookingStatus, BookingStatus[]>> = {
  pending: ["confirmed", "rejected"],
  confirmed: ["preparation"],
  preparation: ["in_progress"],
  in_progress: ["completed"],
};

export const STATUS_LABELS: Record<BookingStatus, string> = {
  pending: "Pending",
  rejected: "Rejected",
  cancelled: "Cancelled",
  confirmed: "Confirmed",
  preparation: "Preparation",
  in_progress: "In progress",
  completed: "Completed",
};

// A booking counts as active (and blocks a duplicate request) in these statuses.
export const ACTIVE_STATUSES: BookingStatus[] = ["pending", "confirmed", "preparation", "in_progress"];
