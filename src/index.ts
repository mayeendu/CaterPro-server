import app from "./app.js";
import { connectDB } from "./config/db.js";
import { env } from "./config/env.js";

// On Vercel the default export is the request handler and app.ts connects on the first request.
// Everywhere else (locally, Render, Railway) this file starts a normal long-running server.
if (!process.env.VERCEL) {
  try {
    await connectDB();
    console.log("MongoDB connected");
    app.listen(env.port, () => {
      console.log(`CaterPro API listening on http://localhost:${env.port}`);
    });
  } catch (error) {
    console.error("Failed to start server:", error);
    process.exit(1);
  }
}

export default app;
