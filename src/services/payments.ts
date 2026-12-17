import { randomBytes } from "node:crypto";
import type Stripe from "stripe";
import type { Document, WithId } from "mongodb";
import { getDB } from "../config/db.js";
import type { TransactionStatus } from "../constants/payments.js";
import { isDuplicateKeyError } from "../utils/validate.js";
import { notify } from "./notifications.js";
import { getStripe, toMinorUnits } from "./stripe.js";

export const transactions = () => getDB().collection("transactions");
const bookings = () => getDB().collection("bookings");

const bdt = (n: number) => `৳${n.toLocaleString("en-IN")}`;

// CP-20261217-9F3A6C21: readable, unique (also enforced by an index) and safe to show to customers.
export function newTransactionId() {
  const day = new Date().toISOString().slice(0, 10).replaceAll("-", "");
  return `CP-${day}-${randomBytes(4).toString("hex").toUpperCase()}`;
}

const intentId = (session: Stripe.Checkout.Session) =>
  typeof session.payment_intent === "string" ? session.payment_intent : (session.payment_intent?.id ?? null);

async function markFailed(tx: WithId<Document>, reason: string, failBooking: boolean) {
  const res = await transactions().updateOne(
    { _id: tx._id, status: "pending" },
    { $set: { status: "failed", failureReason: reason, updatedAt: new Date() } }
  );
  if (res.modifiedCount && failBooking) {
    await bookings().updateOne(
      { _id: tx.bookingId, paymentStatus: { $in: ["unpaid", "pending"] } },
      { $set: { paymentStatus: "failed", updatedAt: new Date() } }
    );
  }
}

// Marks the transaction and its booking paid. Every write is conditional, so a webhook and the success page
// arriving together, or Stripe retrying, can only settle the payment once.
async function markPaid(tx: WithId<Document>, session: Stripe.Checkout.Session): Promise<TransactionStatus> {
  const now = new Date();
  const paymentIntentId = intentId(session);
  try {
    const res = await transactions().updateOne(
      { _id: tx._id, status: "pending" },
      {
        $set: {
          status: "paid",
          paidAt: now,
          paymentIntentId,
          method: session.payment_method_types?.[0] ?? "card",
          updatedAt: now,
        },
      }
    );
    if (!res.modifiedCount) {
      const current = await transactions().findOne({ _id: tx._id });
      return (current?.status as TransactionStatus) ?? "pending";
    }
  } catch (err) {
    // The unique "one paid transaction per booking" index fired: this booking was already paid through another
    // checkout. Give this money back straight away rather than charging twice.
    if (!isDuplicateKeyError(err)) throw err;
    await refundDuplicate(tx, paymentIntentId);
    return "refunded";
  }

  await bookings().updateOne(
    { _id: tx.bookingId, paymentStatus: { $ne: "paid" } },
    { $set: { paymentStatus: "paid", paidAt: now, transactionId: tx.transactionId, updatedAt: now } }
  );
  await Promise.all([
    notify([tx.customerId], {
      type: "payment_success",
      title: "Payment successful",
      message: `We received ${bdt(tx.amount)} for ${tx.packageName}. Transaction ${tx.transactionId}.`,
      link: `/dashboard/customer/bookings/${tx.bookingId}`,
    }, { subject: `Payment received: ${tx.packageName}`, lines: ["Keep this email as your receipt. You can also find it under Payment history."], actionLabel: "View booking" }),
    notify([tx.managerId], {
      type: "payment_received",
      title: "Payment received",
      message: `${bdt(tx.amount)} was paid for ${tx.packageName}. Transaction ${tx.transactionId}.`,
      link: `/dashboard/manager/payments?tx=${tx._id}`,
    }, { subject: `Payment received for ${tx.packageName}`, actionLabel: "View payment" }),
  ]);
  return "paid";
}

async function refundDuplicate(tx: WithId<Document>, paymentIntentId: string | null) {
  const stripe = getStripe();
  let refundId: string | null = null;
  try {
    if (stripe && paymentIntentId) refundId = (await stripe.refunds.create({ payment_intent: paymentIntentId })).id;
  } catch (err) {
    console.error(`Could not refund duplicate payment ${tx.transactionId}`, err);
  }
  await transactions().updateOne(
    { _id: tx._id, status: "pending" },
    {
      $set: {
        status: refundId ? "refunded" : "failed",
        paymentIntentId,
        refundId,
        refundedAt: refundId ? new Date() : null,
        failureReason: refundId
          ? "This booking was already paid, so this payment was refunded automatically"
          : "This booking was already paid. The duplicate payment needs a manual refund in Stripe",
        updatedAt: new Date(),
      },
    }
  );
}

// Applies what Stripe says about a Checkout Session. Only a session Stripe reports as paid, for the exact amount
// and currency we asked for, can mark a booking paid.
export async function settleSession(session: Stripe.Checkout.Session): Promise<TransactionStatus | null> {
  const tx = await transactions().findOne({ stripeSessionId: session.id });
  if (!tx) return null;
  if (tx.status !== "pending") return tx.status as TransactionStatus;

  if (session.payment_status === "paid") {
    const matches =
      session.amount_total === toMinorUnits(tx.amount) &&
      session.currency?.toLowerCase() === tx.currency &&
      session.metadata?.transactionId === tx.transactionId;
    if (!matches) {
      console.error(`Stripe session ${session.id} doesn't match transaction ${tx.transactionId}`);
      await markFailed(tx, "The payment didn't match the booking total. Contact support.", false);
      return "failed";
    }
    return markPaid(tx, session);
  }
  if (session.status === "expired") {
    await markFailed(tx, "The checkout page closed before payment", false);
    return "failed";
  }
  return "pending";
}

export async function failAsyncPayment(session: Stripe.Checkout.Session) {
  const tx = await transactions().findOne({ stripeSessionId: session.id });
  if (tx) await markFailed(tx, "The payment didn't go through", true);
}

// A full refund made in the Stripe dashboard is mirrored on the transaction and booking.
export async function recordRefund(charge: Stripe.Charge) {
  const paymentIntentId = typeof charge.payment_intent === "string" ? charge.payment_intent : charge.payment_intent?.id;
  if (!paymentIntentId || !charge.refunded) return;
  const tx = await transactions().findOneAndUpdate(
    { paymentIntentId, status: "paid" },
    { $set: { status: "refunded", refundedAt: new Date(), updatedAt: new Date() } }
  );
  if (!tx) return;
  await bookings().updateOne({ _id: tx.bookingId }, { $set: { paymentStatus: "refunded", updatedAt: new Date() } });
  await notify([tx.customerId], {
    type: "payment_refunded",
    title: "Payment refunded",
    message: `${bdt(tx.amount)} for ${tx.packageName} was refunded. It can take 5 to 10 days to reach you.`,
    link: `/dashboard/customer/bookings/${tx.bookingId}`,
  });
}
