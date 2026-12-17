import express from "express";
import cors from "cors";
import { env } from "./config/env.js";
import healthRouter from "./routes/health.js";
import usersRouter from "./routes/users.js";
import { errorHandler, notFound } from "./middleware/errorHandler.js";

const app = express();

app.use(
  cors({
    origin: env.clientUrls,
    credentials: true,
  })
);
app.use(express.json());

app.get("/", (_req, res) => {
  res.json({ success: true, message: "Welcome to the CaterPro API" });
});
app.use("/api/health", healthRouter);
app.use("/api/users", usersRouter);

app.use(notFound);
app.use(errorHandler);

export default app;
