import express from "express";
import cors from "cors";
import { connectDB } from "./config/db.js";
import { env } from "./config/env.js";
import healthRouter from "./routes/health.js";
import usersRouter from "./routes/users.js";
import categoriesRouter from "./routes/categories.js";
import packagesRouter from "./routes/packages.js";
import uploadsRouter from "./routes/uploads.js";
import bookingsRouter from "./routes/bookings.js";
import notificationsRouter from "./routes/notifications.js";
import paymentsRouter, { stripeWebhook } from "./routes/payments.js";
import statsRouter from "./routes/stats.js";
import assistantRouter from "./routes/assistant.js";
import reviewsRouter from "./routes/reviews.js";
import contactRouter from "./routes/contact.js";
import wishlistRouter from "./routes/wishlist.js";
import adminRouter from "./routes/admin.js";
import managerProfileRouter from "./routes/managerProfile.js";
import { errorHandler, notFound } from "./middleware/errorHandler.js";

const app = express();
// Behind one proxy in production (Vercel), so req.ip is the visitor, not the proxy. Used by the rate limiter.
app.set("trust proxy", 1);

app.use(
  cors({
    origin: env.clientUrls,
    credentials: true,
    // Lets the browser read the file name of downloads such as quotation PDFs.
    exposedHeaders: ["Content-Disposition"],
  })
);
// Every request needs the database. On serverless hosts a fresh instance connects here, on its first request.
app.use(async (_req, _res, next) => {
  await connectDB();
  next();
});
// Stripe signs the raw body, so the webhook must be read before express.json() parses it.
app.post("/api/payments/webhook", express.raw({ type: "application/json", limit: "1mb" }), stripeWebhook);
app.use(express.json());

app.get("/", (_req, res) => {
  res.json({ success: true, message: "Welcome to the CaterPro API" });
});
app.use("/api/health", healthRouter);
app.use("/api/users", usersRouter);
app.use("/api/categories", categoriesRouter);
app.use("/api/packages", packagesRouter);
app.use("/api/uploads", uploadsRouter);
app.use("/api/bookings", bookingsRouter);
app.use("/api/notifications", notificationsRouter);
app.use("/api/payments", paymentsRouter);
app.use("/api/stats", statsRouter);
app.use("/api/assistant", assistantRouter);
app.use("/api/reviews", reviewsRouter);
app.use("/api/contact", contactRouter);
app.use("/api/wishlist", wishlistRouter);
app.use("/api/admin", adminRouter);
app.use("/api/manager-profile", managerProfileRouter);

app.use(notFound);
app.use(errorHandler);

export default app;
