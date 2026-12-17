export const TRANSACTION_STATUSES = ["pending", "paid", "failed", "refunded"] as const;
export type TransactionStatus = (typeof TRANSACTION_STATUSES)[number];

// Stripe takes at most 8 digits in the smallest unit (99,999,999 paisa), so one online payment tops out just under ৳10 lakh.
export const MAX_ONLINE_TOTAL = 999_999;

// How long a Stripe Checkout page stays open. Stripe's minimum is 30 minutes.
export const CHECKOUT_MINUTES = 30;

// A completed booking in one of these states still owes its total. Paid and refunded bookings are settled.
export const OWING_PAYMENT_STATUSES = ["unpaid", "pending", "failed"];
