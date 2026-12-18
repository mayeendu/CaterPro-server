import { Router, type Request, type Response } from "express";
import { ObjectId, type Document } from "mongodb";
import type Stripe from "stripe";
import { getDB } from "../config/db.js";
import { clientUrl, env } from "../config/env.js";
import { CHECKOUT_MINUTES, MAX_ONLINE_TOTAL, OWING_PAYMENT_STATUSES } from "../constants/payments.js";
import { requireRole, verifyToken, type AuthUser } from "../middleware/auth.js";
import { ApiError } from "../middleware/errorHandler.js";
import {
  failAsyncPayment,
  newTransactionId,
  recordRefund,
  settleSession,
  transactions,
} from "../services/payments.js";
import { getStripe, toMinorUnits } from "../services/stripe.js";
import { escapeRegex, isDuplicateKeyError, parse, toObjectId } from "../utils/validate.js";
import { checkoutSchema, transactionListQuery, verifySchema } from "../validation/payments.js";

const router = Router();
const bookings = () => getDB().collection("bookings");
const NOT_FOUND = "Transaction not found";

function requireStripe() {
  const stripe = getStripe();
  if (!stripe) throw new ApiError(503, "Online payment isn't set up yet. Please try again later.");
  return stripe;
}

// Stripe POSTs payment events here. It is mounted before express.json() so the signature can be checked on the raw body.
export async function stripeWebhook(req: Request, res: Response) {
  const stripe = getStripe();
  if (!stripe || !env.stripeWebhookSecret) throw new ApiError(503, "Stripe webhooks aren't set up");
  const signature = req.headers["stripe-signature"];
  let event: Stripe.Event;
  try {
    event = stripe.webhooks.constructEvent(req.body as Buffer, String(signature ?? ""), env.stripeWebhookSecret);
  } catch {
    throw new ApiError(400, "Invalid Stripe signature");
  }

  switch (event.type) {
    case "checkout.session.completed":
    case "checkout.session.async_payment_succeeded":
    case "checkout.session.expired":
      // Re-read the session from Stripe so only Stripe's current answer counts.
      await settleSession(await stripe.checkout.sessions.retrieve(event.data.object.id));
      break;
    case "checkout.session.async_payment_failed":
      await failAsyncPayment(event.data.object);
      break;
    case "charge.refunded":
      await recordRefund(event.data.object);
      break;
  }
  res.json({ received: true });
}

router.use(verifyToken);

// Starts a Stripe Checkout for the full booking total. Only the customer, only once the event is completed, and
// only while the booking is unpaid. An open checkout for the same booking is reused instead of starting a second one.
router.post("/checkout", requireRole("customer"), async (req, res) => {
  const { bookingId } = parse(checkoutSchema, req.body);
  const stripe = requireStripe();
  const user = req.user!;
  const booking = await bookings().findOne({ _id: new ObjectId(bookingId), customerId: new ObjectId(user.id) });
  if (!booking) throw new ApiError(404, "Booking not found");
  if (booking.paymentStatus === "paid") throw new ApiError(409, "This booking is already paid");
  if (booking.paymentStatus === "refunded") throw new ApiError(409, "This booking was refunded. Contact support to pay again.");
  if (booking.status !== "completed") {
    throw new ApiError(409, "You can pay once the caterer marks the event completed");
  }
  if (booking.totalAmount > MAX_ONLINE_TOTAL) {
    throw new ApiError(422, "This total is above the online payment limit. Contact support to arrange payment.");
  }

  const open = await transactions().findOne({ bookingId: booking._id, status: "pending" });
  if (open) {
    if (!open.stripeSessionId) throw new ApiError(409, "A payment is already starting for this booking. Try again in a moment.");
    const session = await stripe.checkout.sessions.retrieve(open.stripeSessionId).catch(async (err: unknown) => {
      // Stripe doesn't know the session, e.g. after the secret key was switched to another Stripe account.
      // Nothing can have been paid through it on this account, so drop it and start a new checkout below.
      if ((err as { code?: string }).code === "resource_missing") {
        await transactions().updateOne(
          { _id: open._id, status: "pending" },
          { $set: { status: "failed", failureReason: "Stripe no longer has this payment page", updatedAt: new Date() } }
        );
        return null;
      }
      console.error("Stripe checkout lookup failed", err);
      throw new ApiError(502, "We couldn't reach the payment service. Please try again.");
    });
    if (session) {
      if (session.status === "open" && session.url) {
        return res.json({ success: true, data: { url: session.url, transactionId: open.transactionId } });
      }
      const outcome = await settleSession(session);
      if (outcome === "paid") throw new ApiError(409, "This booking is already paid");
      if (outcome === "pending") throw new ApiError(409, "Your last payment is still being processed. Check back shortly.");
    }
  }

  const now = new Date();
  const tx = {
    transactionId: newTransactionId(),
    bookingId: booking._id,
    customerId: booking.customerId,
    managerId: booking.managerId,
    packageName: booking.packageSnapshot.name,
    amount: booking.totalAmount,
    currency: env.stripeCurrency,
    provider: "stripe",
    method: null,
    status: "pending",
    stripeSessionId: null as string | null,
    createdAt: now,
    updatedAt: now,
  };
  let insertedId: ObjectId;
  try {
    ({ insertedId } = await transactions().insertOne(tx));
  } catch (err) {
    // Another request started a checkout for this booking at the same moment (one pending transaction per booking).
    if (isDuplicateKeyError(err)) throw new ApiError(409, "A payment is already starting for this booking. Try again in a moment.");
    throw err;
  }

  let session: Stripe.Checkout.Session;
  try {
    const eventDay = booking.eventDate.toISOString().slice(0, 10);
    session = await stripe.checkout.sessions.create(
      {
        mode: "payment",
        line_items: [
          {
            quantity: booking.guestCount,
            price_data: {
              currency: env.stripeCurrency,
              unit_amount: toMinorUnits(booking.packageSnapshot.pricePerPerson),
              product_data: {
                name: `${booking.packageSnapshot.name} (per guest)`,
                description: `${booking.eventType} on ${eventDay}. Booking #${String(booking._id).slice(-6).toUpperCase()}`,
              },
            },
          },
        ],
        customer_email: user.email,
        client_reference_id: tx.transactionId,
        metadata: { bookingId: String(booking._id), transactionId: tx.transactionId },
        payment_intent_data: { metadata: { bookingId: String(booking._id), transactionId: tx.transactionId } },
        success_url: `${clientUrl}/dashboard/customer/payments/success?session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: `${clientUrl}/dashboard/customer/bookings/${booking._id}?payment=cancelled`,
        expires_at: Math.floor(now.getTime() / 1000) + CHECKOUT_MINUTES * 60 + 60,
      },
      { idempotencyKey: tx.transactionId }
    );
  } catch (err) {
    console.error("Stripe checkout failed", err);
    await transactions().updateOne(
      { _id: insertedId, status: "pending" },
      { $set: { status: "failed", failureReason: "The payment page couldn't be opened", updatedAt: new Date() } }
    );
    throw new ApiError(502, "We couldn't open the payment page. Please try again.");
  }

  if (session.amount_total !== toMinorUnits(booking.totalAmount)) {
    // Should never happen: the line item is the same price × guests the total was built from.
    await stripe.checkout.sessions.expire(session.id).catch(() => {});
    await transactions().updateOne(
      { _id: insertedId },
      { $set: { status: "failed", failureReason: "Amount check failed", stripeSessionId: session.id, updatedAt: new Date() } }
    );
    throw new ApiError(500, "Payment amount check failed");
  }
  await transactions().updateOne({ _id: insertedId }, { $set: { stripeSessionId: session.id, updatedAt: new Date() } });
  res.status(201).json({ success: true, data: { url: session.url, transactionId: tx.transactionId } });
});

// The success page calls this with the session id Stripe put in the URL. The answer comes from Stripe, not the browser.
router.post("/verify", requireRole("customer"), async (req, res) => {
  const { sessionId } = parse(verifySchema, req.body);
  const stripe = requireStripe();
  const owned = await transactions().findOne({ stripeSessionId: sessionId, customerId: new ObjectId(req.user!.id) });
  if (!owned) throw new ApiError(404, NOT_FOUND);
  if (owned.status === "pending") await settleSession(await stripe.checkout.sessions.retrieve(sessionId));
  const tx = await transactions().findOne({ _id: owned._id });
  res.json({
    success: true,
    data: {
      _id: tx!._id,
      transactionId: tx!.transactionId,
      status: tx!.status,
      amount: tx!.amount,
      packageName: tx!.packageName,
      bookingId: tx!.bookingId,
      paidAt: tx!.paidAt ?? null,
      failureReason: tx!.failureReason ?? null,
    },
  });
});

function scopeFor(user: AuthUser): Document {
  if (user.role === "customer") return { customerId: new ObjectId(user.id) };
  if (user.role === "manager") return { managerId: new ObjectId(user.id) };
  return {};
}

const person = (field: string, as: string, withContact: boolean): Document[] => [
  {
    $lookup: {
      from: "user",
      localField: field,
      foreignField: "_id",
      pipeline: [{ $project: withContact ? { name: 1, email: 1, phone: 1 } : { name: 1 } }],
      as,
    },
  },
  { $set: { [as]: { $first: `$${as}` } } },
];

const bookingInfo: Document[] = [
  {
    $lookup: {
      from: "bookings",
      localField: "bookingId",
      foreignField: "_id",
      pipeline: [{ $project: { eventDate: 1, eventType: 1, guestCount: 1, status: 1, location: 1 } }],
      as: "booking",
    },
  },
  { $set: { booking: { $first: "$booking" } } },
];

// Transaction history: a customer's own payments, a manager's incoming payments, or every payment for admins.
router.get("/", async (req, res) => {
  const q = parse(transactionListQuery, req.query);
  const user = req.user!;
  const match: Document = scopeFor(user);
  if (q.status) match.status = q.status;
  if (q.manager && user.role === "admin") match.managerId = new ObjectId(q.manager);

  const search: Document[] = [];
  if (q.search) {
    const regex = { $regex: escapeRegex(q.search), $options: "i" };
    search.push({
      $match: { $or: [{ transactionId: regex }, { packageName: regex }, ...(user.role === "customer" ? [] : [{ "customer.name": regex }])] },
    });
  }

  const [result] = await transactions()
    .aggregate([
      { $match: match },
      ...person("customerId", "customer", user.role !== "customer"),
      ...search,
      { $sort: { createdAt: -1, _id: -1 } },
      {
        $facet: {
          items: [
            { $skip: (q.page - 1) * q.limit },
            { $limit: q.limit },
            ...person("managerId", "manager", false),
            ...bookingInfo,
            { $project: { stripeSessionId: 0, paymentIntentId: 0, refundId: 0 } },
          ],
          total: [{ $count: "n" }],
        },
      },
    ])
    .toArray();
  const total = result?.total[0]?.n ?? 0;
  res.json({
    success: true,
    data: { items: result?.items ?? [], total, page: q.page, limit: q.limit, totalPages: Math.max(1, Math.ceil(total / q.limit)) },
  });
});

// Money totals for the payments overview: received, refunded, failed, and completed bookings still awaiting payment.
router.get("/summary", async (req, res) => {
  const user = req.user!;
  const scope = scopeFor(user);
  const [byStatus, awaiting] = await Promise.all([
    transactions()
      .aggregate([{ $match: scope }, { $group: { _id: "$status", amount: { $sum: "$amount" }, count: { $sum: 1 } } }])
      .toArray(),
    bookings()
      .aggregate([
        { $match: { ...scope, status: "completed", paymentStatus: { $in: OWING_PAYMENT_STATUSES } } },
        { $group: { _id: null, amount: { $sum: "$totalAmount" }, count: { $sum: 1 } } },
      ])
      .toArray(),
  ]);
  const pick = (status: string) => {
    const row = byStatus.find((r) => r._id === status);
    return { amount: row?.amount ?? 0, count: row?.count ?? 0 };
  };
  res.json({
    success: true,
    data: {
      paid: pick("paid"),
      pending: pick("pending"),
      failed: pick("failed"),
      refunded: pick("refunded"),
      awaiting: { amount: awaiting[0]?.amount ?? 0, count: awaiting[0]?.count ?? 0 },
    },
  });
});

router.get("/:id", async (req, res) => {
  const user = req.user!;
  const _id = toObjectId(req.params.id, NOT_FOUND);
  const [tx] = await transactions()
    .aggregate([
      { $match: { _id, ...scopeFor(user) } },
      ...person("customerId", "customer", user.role !== "customer"),
      ...person("managerId", "manager", user.role === "admin"),
      ...bookingInfo,
      { $project: { stripeSessionId: 0, refundId: 0, ...(user.role === "customer" ? { paymentIntentId: 0 } : {}) } },
    ])
    .toArray();
  if (!tx) throw new ApiError(404, NOT_FOUND);
  res.json({ success: true, data: tx });
});

export default router;
