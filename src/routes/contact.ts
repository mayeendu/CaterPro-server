import { Router } from "express";
import { getDB } from "../config/db.js";
import { rateLimit } from "../middleware/rateLimit.js";
import { notify } from "../services/notifications.js";
import { parse } from "../utils/validate.js";
import { contactSchema } from "../validation/contact.js";

const router = Router();
const TOPIC_LABELS = { general: "General question", booking: "Booking help", partner: "Catering partner request", feedback: "Feedback" };

// The contact form. Messages are stored and every active admin is notified.
router.post(
  "/",
  rateLimit({ windowMs: 60 * 60_000, max: 5, message: "You've sent several messages already. Please try again in an hour." }),
  async (req, res) => {
    const data = parse(contactSchema, req.body);
    const doc = { ...data, phone: data.phone || null, status: "new", createdAt: new Date() };
    const { insertedId } = await getDB().collection("contactMessages").insertOne(doc);
    const admins = await getDB()
      .collection("user")
      .find({ role: "admin", status: { $ne: "inactive" } }, { projection: { _id: 1 } })
      .toArray();
    await notify(
      admins.map((a) => a._id),
      {
        type: "contact_message",
        title: `${TOPIC_LABELS[data.topic]} from ${data.name}`,
        message: `${data.email}${doc.phone ? `, ${doc.phone}` : ""}: ${data.message.slice(0, 160)}${data.message.length > 160 ? "…" : ""}`,
      }
    );
    res.status(201).json({ success: true, data: { _id: insertedId }, message: "Thanks, we'll reply by email within one working day." });
  }
);

export default router;
