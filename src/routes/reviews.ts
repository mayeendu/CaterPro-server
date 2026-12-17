import { Router } from "express";
import { ObjectId, type Document } from "mongodb";
import { getDB } from "../config/db.js";
import { requireRole, verifyToken } from "../middleware/auth.js";
import { ApiError } from "../middleware/errorHandler.js";
import { notify } from "../services/notifications.js";
import { isDuplicateKeyError, parse, toObjectId } from "../utils/validate.js";
import { packageReviewQuery, reviewSchema } from "../validation/reviews.js";

const router = Router();
const reviews = () => getDB().collection("reviews");

// The reviewer's public name and photo. Reviews by deactivated accounts are left out.
const reviewerStages: Document[] = [
  {
    $lookup: {
      from: "user",
      localField: "customerId",
      foreignField: "_id",
      pipeline: [{ $project: { name: 1, image: 1, status: 1 } }],
      as: "customer",
    },
  },
  { $set: { customer: { $first: "$customer" } } },
  { $match: { "customer.status": { $ne: "inactive" } } },
  {
    $project: {
      rating: 1,
      comment: 1,
      eventType: 1,
      packageId: 1,
      packageName: 1,
      createdAt: 1,
      customer: { name: "$customer.name", image: "$customer.image" },
    },
  },
];

// Testimonials for the home page: recent good reviews.
router.get("/featured", async (_req, res) => {
  const data = await reviews()
    .aggregate([{ $match: { rating: { $gte: 4 } } }, { $sort: { createdAt: -1 } }, { $limit: 12 }, ...reviewerStages, { $limit: 6 }])
    .toArray();
  res.json({ success: true, data });
});

// Reviews for one package, with its average and how ratings spread.
router.get("/", async (req, res) => {
  const q = parse(packageReviewQuery, req.query);
  const packageId = new ObjectId(q.packageId);
  const [result] = await reviews()
    .aggregate([
      { $match: { packageId } },
      {
        $facet: {
          items: [{ $sort: { createdAt: -1 } }, { $skip: (q.page - 1) * q.limit }, { $limit: q.limit }, ...reviewerStages],
          summary: [{ $group: { _id: null, average: { $avg: "$rating" }, count: { $sum: 1 } } }],
          byRating: [{ $group: { _id: "$rating", count: { $sum: 1 } } }],
        },
      },
    ])
    .toArray();
  const total: number = result.summary[0]?.count ?? 0;
  const byRating = Object.fromEntries([5, 4, 3, 2, 1].map((r) => [r, result.byRating.find((b: Document) => b._id === r)?.count ?? 0]));
  res.json({
    success: true,
    data: {
      items: result.items,
      average: total ? Math.round(result.summary[0].average * 10) / 10 : null,
      byRating,
      total,
      page: q.page,
      limit: q.limit,
      totalPages: Math.max(1, Math.ceil(total / q.limit)),
    },
  });
});

// A customer reviews a booking once it is completed and paid.
router.post("/", verifyToken, requireRole("customer"), async (req, res) => {
  const user = req.user!;
  const { bookingId, rating, comment } = parse(reviewSchema, req.body);
  const booking = await getDB()
    .collection("bookings")
    .findOne({ _id: new ObjectId(bookingId), customerId: new ObjectId(user.id) });
  if (!booking) throw new ApiError(404, "Booking not found");
  if (booking.status !== "completed" || booking.paymentStatus !== "paid") {
    throw new ApiError(409, "You can review a booking once the event is completed and paid");
  }

  const doc = {
    bookingId: booking._id,
    customerId: booking.customerId,
    managerId: booking.managerId,
    packageId: booking.packageId,
    packageName: booking.packageSnapshot.name,
    eventType: booking.eventType,
    rating,
    comment,
    createdAt: new Date(),
  };
  try {
    const { insertedId } = await reviews().insertOne(doc);
    await notify([booking.managerId], {
      type: "review_received",
      title: `New ${rating}-star review`,
      message: `${user.name} reviewed ${booking.packageSnapshot.name}.`,
      link: `/packages/${booking.packageId}#reviews`,
    });
    res.status(201).json({ success: true, data: { _id: insertedId, ...doc } });
  } catch (err) {
    if (isDuplicateKeyError(err)) throw new ApiError(409, "You've already reviewed this booking");
    throw err;
  }
});

// Admins remove reviews that break the rules (spam, abuse).
router.delete("/:id", verifyToken, requireRole("admin"), async (req, res) => {
  const { deletedCount } = await reviews().deleteOne({ _id: toObjectId(req.params.id, "Review not found") });
  if (!deletedCount) throw new ApiError(404, "Review not found");
  res.json({ success: true, message: "Review removed" });
});

export default router;
