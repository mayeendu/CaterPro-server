import { Router } from "express";
import { ObjectId, type Document } from "mongodb";
import { getDB } from "../config/db.js";
import {
  ACTIVE_STATUSES,
  ISSUE_REASON_LABELS,
  MANAGER_TRANSITIONS,
  STATUS_LABELS,
  type BookingStatus,
} from "../constants/bookings.js";
import { PUBLIC_PACKAGE_MATCH } from "../constants/filters.js";
import { MAX_ONLINE_TOTAL, OWING_PAYMENT_STATUSES } from "../constants/payments.js";
import { requireRole, verifyToken, type AuthUser } from "../middleware/auth.js";
import { ApiError } from "../middleware/errorHandler.js";
import { notify } from "../services/notifications.js";
import { QUOTATION_STATUSES, quotationNumber, renderQuotation } from "../services/quotation.js";
import { dayToDate, todayInDhaka } from "../utils/dates.js";
import { escapeRegex, parse, toObjectId } from "../utils/validate.js";
import {
  bookingListQuery,
  calendarQuery,
  cancelSchema,
  createBookingSchema,
  reportIssueSchema,
  resolveIssueSchema,
  statusUpdateSchema,
} from "../validation/bookings.js";

const router = Router();
const bookings = () => getDB().collection("bookings");
const NOT_FOUND = "Booking not found";
const CALENDAR_STATUSES: BookingStatus[] = ["confirmed", "preparation", "in_progress", "completed"];

const bdt = (n: number) => `৳${n.toLocaleString("en-IN")}`;
const bookingLink = (role: "customer" | "manager", id: ObjectId | string) => `/dashboard/${role}/bookings/${id}`;

router.use(verifyToken);

// Customer sends a booking request. The total comes from the package price in the database, never from the client.
router.post("/", requireRole("customer"), async (req, res) => {
  const input = parse(createBookingSchema, req.body);
  const packageId = new ObjectId(input.packageId);
  const customerId = new ObjectId(req.user!.id);

  const [pkg] = await getDB()
    .collection("packages")
    .aggregate([
      { $match: { _id: packageId, ...PUBLIC_PACKAGE_MATCH } },
      { $lookup: { from: "user", localField: "managerId", foreignField: "_id", pipeline: [{ $project: { status: 1 } }], as: "manager" } },
      { $match: { "manager.status": { $ne: "inactive" } } },
      { $lookup: { from: "categories", localField: "categoryId", foreignField: "_id", pipeline: [{ $project: { name: 1 } }], as: "category" } },
    ])
    .toArray();
  if (!pkg) throw new ApiError(404, "This package isn't available for booking");
  if (input.guestCount < pkg.minGuests) {
    throw new ApiError(400, `guestCount: This package needs at least ${pkg.minGuests} guests`);
  }

  const eventDate = dayToDate(input.eventDate);
  const duplicate = await bookings().countDocuments(
    { customerId, packageId, eventDate, status: { $in: ACTIVE_STATUSES } },
    { limit: 1 }
  );
  if (duplicate) throw new ApiError(409, "You already have an active booking for this package on that date");

  const totalAmount = pkg.pricePerPerson * input.guestCount;
  if (totalAmount > MAX_ONLINE_TOTAL) {
    const maxGuests = Math.floor(MAX_ONLINE_TOTAL / pkg.pricePerPerson);
    throw new ApiError(400, `guestCount: The total can be at most ${bdt(MAX_ONLINE_TOTAL)} to pay online. Book up to ${maxGuests} guests for this package`);
  }
  const now = new Date();
  const doc = {
    customerId,
    managerId: pkg.managerId,
    packageId,
    packageSnapshot: {
      name: pkg.name,
      description: pkg.description,
      image: pkg.images[0] ?? null,
      pricePerPerson: pkg.pricePerPerson,
      minGuests: pkg.minGuests,
      categoryName: pkg.category[0]?.name ?? null,
      additionalInfo: pkg.additionalInfo ?? "",
      menuItems: pkg.menuItems,
    },
    eventType: input.eventType,
    eventDate,
    location: input.location,
    guestCount: input.guestCount,
    specialInstructions: input.specialInstructions ?? "",
    totalAmount,
    status: "pending" as BookingStatus,
    paymentStatus: "unpaid",
    statusHistory: [{ status: "pending", at: now, by: customerId, role: "customer" }],
    createdAt: now,
    updatedAt: now,
  };
  const { insertedId } = await bookings().insertOne(doc);

  await Promise.all([
    notify([pkg.managerId], {
      type: "booking_requested",
      title: "New booking request",
      message: `${req.user!.name} requested ${pkg.name} for ${input.guestCount} guests on ${input.eventDate}.`,
      link: bookingLink("manager", insertedId),
    }, { subject: `New booking request: ${pkg.name}`, lines: ["Accept or decline it from your dashboard."], actionLabel: "Review the request" }),
    notify([customerId], {
      type: "booking_submitted",
      title: "Booking request sent",
      message: `Your total for ${pkg.name} is ${bdt(totalAmount)} (${input.guestCount} guests × ${bdt(pkg.pricePerPerson)}). You pay after the event.`,
      link: bookingLink("customer", insertedId),
    }, { subject: `Booking request sent: ${pkg.name}`, lines: ["We'll email you when the caterer confirms it."], actionLabel: "View your booking" }),
  ]);

  res.status(201).json({ success: true, data: { _id: insertedId, ...doc } });
});

function scopeFor(user: AuthUser): Document {
  if (user.role === "customer") return { customerId: new ObjectId(user.id) };
  if (user.role === "manager") return { managerId: new ObjectId(user.id) };
  return {};
}

const personLookup = (field: string, as: string): Document[] => [
  {
    $lookup: {
      from: "user",
      localField: field,
      foreignField: "_id",
      pipeline: [{ $project: { name: 1, email: 1, phone: 1, image: 1 } }],
      as,
    },
  },
  { $set: { [as]: { $first: `$${as}` } } },
];

// Lists bookings: customers see theirs, managers the ones for their packages, admins all.
router.get("/", async (req, res) => {
  const q = parse(bookingListQuery, req.query);
  const user = req.user!;
  const match: Document = scopeFor(user);
  if (q.status.length) match.status = { $in: q.status };
  if (q.paymentStatus) match.paymentStatus = q.paymentStatus;
  if (q.awaitingPayment === "true") Object.assign(match, { status: "completed", paymentStatus: { $in: OWING_PAYMENT_STATUSES } });
  if (q.manager && user.role === "admin") match.managerId = new ObjectId(q.manager);
  if (q.issues === "open") match["issues.status"] = "open";
  if (q.issues === "any") match["issues.0"] = { $exists: true };
  if (q.from || q.to) {
    match.eventDate = { ...(q.from && { $gte: dayToDate(q.from) }), ...(q.to && { $lte: dayToDate(q.to) }) };
  }

  const searchMatch: Document[] = [];
  if (q.search) {
    const regex = { $regex: escapeRegex(q.search), $options: "i" };
    searchMatch.push({
      $match:
        user.role === "customer"
          ? { "packageSnapshot.name": regex }
          : { $or: [{ "customer.name": regex }, { "packageSnapshot.name": regex }] },
    });
  }
  const sort =
    q.sort === "event_asc" ? { eventDate: 1, _id: 1 } : q.sort === "event_desc" ? { eventDate: -1, _id: 1 } : { createdAt: -1, _id: 1 };

  const [result] = await bookings()
    .aggregate([
      { $match: match },
      ...personLookup("customerId", "customer"),
      ...personLookup("managerId", "manager"),
      ...ownIssuesOnly(user),
      ...searchMatch,
      {
        $facet: {
          items: [
            { $sort: sort },
            { $skip: (q.page - 1) * q.limit },
            { $limit: q.limit },
            {
              $project: {
                "packageSnapshot.menuItems": 0,
                "packageSnapshot.description": 0,
                "packageSnapshot.additionalInfo": 0,
                statusHistory: 0,
                "manager.email": 0,
                "manager.phone": 0,
              },
            },
          ],
          total: [{ $count: "n" }],
        },
      },
    ])
    .toArray();
  const total: number = result?.total[0]?.n ?? 0;
  res.json({
    success: true,
    data: { items: result?.items ?? [], total, page: q.page, limit: q.limit, totalPages: Math.max(1, Math.ceil(total / q.limit)) },
  });
});

// Customers and caterers see only the problems they reported themselves; admins see every report.
function ownIssuesOnly(user: AuthUser): Document[] {
  if (user.role === "admin") return [];
  return [
    {
      $set: {
        issues: {
          $filter: { input: { $ifNull: ["$issues", []] }, cond: { $eq: ["$$this.reportedBy", new ObjectId(user.id)] } },
        },
      },
    },
  ];
}

const hasOpenIssue = (booking: Document, user: AuthUser) =>
  (booking.issues ?? []).some((i: Document) => i.status === "open" && String(i.reportedBy) === user.id);

// Loads a booking the user may see, or answers 404 (also for other people's bookings).
async function loadVisible(id: unknown, user: AuthUser) {
  const booking = await bookings().findOne({ _id: toObjectId(id, NOT_FOUND), ...scopeFor(user) });
  if (!booking) throw new ApiError(404, NOT_FOUND);
  return booking;
}

// The booking with customer, caterer and business details joined, for the detail page and the quotation.
async function loadDetail(id: unknown, user: AuthUser) {
  const base = await loadVisible(id, user);
  const [booking] = await bookings()
    .aggregate([
      { $match: { _id: base._id } },
      ...personLookup("customerId", "customer"),
      ...personLookup("managerId", "manager"),
      { $lookup: { from: "managerProfiles", localField: "managerId", foreignField: "userId", as: "business" } },
      {
        $set: {
          business: {
            $let: {
              vars: { b: { $first: "$business" } },
              in: { businessName: "$$b.businessName", phone: "$$b.phone", address: "$$b.address", image: "$$b.image" },
            },
          },
        },
      },
      ...ownIssuesOnly(user),
      // Customers contact the caterer through the business details, not the manager's personal email.
      ...(user.role === "customer" ? [{ $project: { "manager.email": 0 } }] : []),
    ])
    .toArray();
  return booking;
}

// Events on a manager's calendar (admins see every caterer's): accepted bookings between two days, inclusive.
router.get("/calendar", requireRole("manager", "admin"), async (req, res) => {
  const { from, to } = parse(calendarQuery, req.query);
  const user = req.user!;
  const items = await bookings()
    .aggregate([
      { $match: { ...scopeFor(user), status: { $in: CALENDAR_STATUSES }, eventDate: { $gte: dayToDate(from), $lte: dayToDate(to) } } },
      { $sort: { eventDate: 1, createdAt: 1 } },
      { $limit: 500 },
      ...personLookup("customerId", "customer"),
      {
        $project: {
          eventDate: 1,
          eventType: 1,
          location: 1,
          guestCount: 1,
          status: 1,
          paymentStatus: 1,
          totalAmount: 1,
          packageName: "$packageSnapshot.name",
          customer: { name: "$customer.name", phone: "$customer.phone" },
          managerId: 1,
        },
      },
    ])
    .toArray();
  res.json({ success: true, data: items });
});

router.get("/:id", async (req, res) => {
  const user = req.user!;
  const booking = await loadDetail(req.params.id, user);

  const status = booking.status as BookingStatus;
  const review = await getDB().collection("reviews").findOne({ bookingId: booking._id }, { projection: { rating: 1, comment: 1, createdAt: 1 } });
  res.json({
    success: true,
    data: {
      ...booking,
      allowedTransitions: user.role === "manager" ? (MANAGER_TRANSITIONS[status] ?? []) : [],
      canCancel: (user.role === "customer" && status === "pending") || (user.role === "admin" && ACTIVE_STATUSES.includes(status)),
      awaitingPayment: status === "completed" && OWING_PAYMENT_STATUSES.includes(booking.paymentStatus),
      review,
      canReview: user.role === "customer" && status === "completed" && booking.paymentStatus === "paid" && !review,
      canReportIssue: (user.role === "customer" || user.role === "manager") && !hasOpenIssue(booking, user),
    },
  });
});

// Downloads the quotation as a PDF once the caterer has accepted the booking (the price is then fixed).
router.get("/:id/quotation", async (req, res) => {
  const booking = await loadDetail(req.params.id, req.user!);
  if (!QUOTATION_STATUSES.includes(booking.status)) {
    throw new ApiError(409, "The quotation is available once the caterer accepts this booking");
  }
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `attachment; filename="caterpro-quotation-${quotationNumber(booking)}.pdf"`);
  res.setHeader("Cache-Control", "private, no-store");
  renderQuotation(booking).pipe(res);
});

// Manager moves a booking forward: accept or reject a request, then preparation, in progress, completed.
router.patch("/:id/status", requireRole("manager"), async (req, res) => {
  const user = req.user!;
  const booking = await loadVisible(req.params.id, user);
  const { status: next, note } = parse(statusUpdateSchema, req.body);
  const current = booking.status as BookingStatus;

  if (!(MANAGER_TRANSITIONS[current] ?? []).includes(next)) {
    throw new ApiError(409, `A ${STATUS_LABELS[current].toLowerCase()} booking can't be moved to ${STATUS_LABELS[next].toLowerCase()}`);
  }
  if (next === "confirmed" && booking.eventDate < dayToDate(todayInDhaka())) {
    throw new ApiError(409, "The event date has passed, so this request can't be accepted");
  }

  const now = new Date();
  const set: Document = { status: next, updatedAt: now };
  if (next === "rejected") set.rejectionReason = note ?? "";
  if (next === "confirmed") set.confirmedAt = now;
  if (next === "completed") set.completedAt = now;

  // Only applies if nobody changed the status in the meantime.
  const { modifiedCount } = await bookings().updateOne(
    { _id: booking._id, managerId: new ObjectId(user.id), status: current },
    { $set: set, $push: { statusHistory: { status: next, at: now, by: new ObjectId(user.id), role: "manager", note: note ?? "" } } as Document }
  );
  if (!modifiedCount) throw new ApiError(409, "This booking was just updated. Refresh and try again.");

  const name = booking.packageSnapshot.name;
  const messages: Record<string, { title: string; message: string; type: Parameters<typeof notify>[1]["type"] }> = {
    confirmed: { type: "booking_confirmed", title: "Booking confirmed", message: `${name} is confirmed for your event. Nothing to pay until it's done.` },
    rejected: { type: "booking_rejected", title: "Booking request declined", message: `${name} couldn't be booked${note ? `: ${note}` : "."}` },
    preparation: { type: "booking_progress", title: "Preparation started", message: `Your caterer started preparing ${name}.` },
    in_progress: { type: "booking_progress", title: "Your event is being served", message: `${name} is being served now.` },
    completed: { type: "booking_completed", title: "Event completed: payment open", message: `${name} is complete. You can now pay ${bdt(booking.totalAmount)} online.` },
  };
  // Accepting a request fixes the price: the customer gets the quotation by email too.
  const email =
    next === "confirmed"
      ? {
          subject: `Your quotation for ${name} is ready`,
          lines: [`Total for ${booking.guestCount} guests: ${bdt(booking.totalAmount)}. Download the quotation as a PDF from your booking.`],
          actionLabel: "View quotation",
        }
      : undefined;
  await notify([booking.customerId], { ...messages[next], link: bookingLink("customer", booking._id) }, email);

  res.json({ success: true, data: { _id: booking._id, status: next } });
});

// Customers cancel pending requests. Admins can cancel any active booking, for example a fraudulent one.
router.patch("/:id/cancel", requireRole("customer", "admin"), async (req, res) => {
  const user = req.user!;
  const booking = await loadVisible(req.params.id, user);
  const { reason } = parse(cancelSchema, req.body ?? {});
  const allowed: BookingStatus[] = user.role === "customer" ? ["pending"] : ACTIVE_STATUSES;
  if (!allowed.includes(booking.status)) {
    throw new ApiError(
      409,
      user.role === "customer"
        ? "Only pending requests can be cancelled. Contact your caterer about confirmed bookings."
        : `A ${STATUS_LABELS[booking.status as BookingStatus].toLowerCase()} booking can't be cancelled`
    );
  }

  const now = new Date();
  const { modifiedCount } = await bookings().updateOne(
    { _id: booking._id, status: booking.status },
    {
      $set: { status: "cancelled", cancelledAt: now, cancelledBy: user.role, cancelReason: reason ?? "", updatedAt: now },
      $push: { statusHistory: { status: "cancelled", at: now, by: new ObjectId(user.id), role: user.role, note: reason ?? "" } } as Document,
    }
  );
  if (!modifiedCount) throw new ApiError(409, "This booking was just updated. Refresh and try again.");

  const name = booking.packageSnapshot.name;
  if (user.role === "customer") {
    await notify([booking.managerId], {
      type: "booking_cancelled",
      title: "Booking request cancelled",
      message: `${user.name} cancelled the request for ${name}.`,
      link: bookingLink("manager", booking._id),
    });
  } else {
    const message = `CaterPro cancelled the booking for ${name}${reason ? `: ${reason}` : "."}`;
    await Promise.all([
      notify([booking.customerId], { type: "booking_cancelled", title: "Booking cancelled", message, link: bookingLink("customer", booking._id) }),
      notify([booking.managerId], { type: "booking_cancelled", title: "Booking cancelled", message, link: bookingLink("manager", booking._id) }),
    ]);
  }
  res.json({ success: true, data: { _id: booking._id, status: "cancelled" } });
});

// A customer or caterer reports a problem with one of their bookings. Admins are notified and resolve it.
router.post("/:id/issues", requireRole("customer", "manager"), async (req, res) => {
  const user = req.user!;
  const booking = await loadVisible(req.params.id, user);
  const { reason, message } = parse(reportIssueSchema, req.body);
  if (hasOpenIssue(booking, user)) {
    throw new ApiError(409, "You already reported a problem with this booking. CaterPro will reply soon.");
  }

  const issue = {
    _id: new ObjectId(),
    reason,
    message,
    status: "open",
    reportedBy: new ObjectId(user.id),
    reporterRole: user.role,
    reportedAt: new Date(),
  };
  await bookings().updateOne({ _id: booking._id }, { $push: { issues: issue } as Document, $set: { updatedAt: new Date() } });

  const admins = await getDB()
    .collection("user")
    .find({ role: "admin", status: { $ne: "inactive" } }, { projection: { _id: 1 } })
    .toArray();
  const who = user.role === "customer" ? "A customer" : "A caterer";
  await notify(admins.map((a) => a._id), {
    type: "booking_issue_reported",
    title: `Booking problem reported: ${ISSUE_REASON_LABELS[reason]}`,
    message: `${who} (${user.name}) reported a problem with ${booking.packageSnapshot.name}: ${message.slice(0, 140)}${message.length > 140 ? "…" : ""}`,
    link: `/dashboard/admin/bookings/${booking._id}`,
  });

  res.status(201).json({ success: true, data: issue, message: "Thanks. CaterPro will look into it and reply here." });
});

// An admin closes a report with a note on what was done. The person who reported it is told.
router.patch("/:id/issues/:issueId/resolve", requireRole("admin"), async (req, res) => {
  const user = req.user!;
  const bookingId = toObjectId(req.params.id, NOT_FOUND);
  const issueId = toObjectId(req.params.issueId, "Report not found");
  const { resolution } = parse(resolveIssueSchema, req.body);

  const booking = await bookings().findOne({ _id: bookingId });
  if (!booking) throw new ApiError(404, NOT_FOUND);
  const issue = (booking.issues ?? []).find((i: Document) => String(i._id) === String(issueId));
  if (!issue) throw new ApiError(404, "Report not found");
  if (issue.status !== "open") throw new ApiError(409, "This report is already resolved");

  const now = new Date();
  const { modifiedCount } = await bookings().updateOne(
    { _id: bookingId, issues: { $elemMatch: { _id: issueId, status: "open" } } },
    {
      $set: {
        "issues.$.status": "resolved",
        "issues.$.resolution": resolution,
        "issues.$.resolvedAt": now,
        "issues.$.resolvedBy": new ObjectId(user.id),
        updatedAt: now,
      },
    }
  );
  if (!modifiedCount) throw new ApiError(409, "This report was just updated. Refresh and try again.");

  const role = issue.reporterRole === "manager" ? "manager" : "customer";
  await notify(
    [issue.reportedBy],
    {
      type: "booking_issue_resolved",
      title: "CaterPro replied to your report",
      message: `About ${booking.packageSnapshot.name}: ${resolution}`,
      link: bookingLink(role, bookingId),
    },
    { subject: "CaterPro replied to your report", lines: [`About ${booking.packageSnapshot.name}: ${resolution}`], actionLabel: "View booking" }
  );

  res.json({ success: true, data: { _id: issueId, status: "resolved" } });
});

export default router;
