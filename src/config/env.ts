import "dotenv/config";

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
}

export const env = {
  port: Number(process.env.PORT ?? 5000),
  nodeEnv: process.env.NODE_ENV ?? "development",
  mongoUri: required("MONGODB_URI"),
  dbName: process.env.DB_NAME ?? "caterpro",
  clientUrls: (process.env.CLIENT_URL ?? "http://localhost:3000")
    .split(",")
    .map((url) => url.trim())
    .filter(Boolean),
  betterAuthUrl: process.env.BETTER_AUTH_URL ?? "http://localhost:3000",
  imgbbApiKey: process.env.IMGBB_API_KEY ?? "",
  stripeSecretKey: process.env.STRIPE_SECRET_KEY ?? "",
  stripeWebhookSecret: process.env.STRIPE_WEBHOOK_SECRET ?? "",
  stripeCurrency: (process.env.STRIPE_CURRENCY ?? "bdt").toLowerCase(),
  // Only for local testing against stripe-mock or a fake server, e.g. http://localhost:12111
  stripeApiBase: process.env.STRIPE_API_BASE ?? "",
  geminiApiKey: process.env.GEMINI_API_KEY ?? "",
  geminiModel: process.env.GEMINI_MODEL ?? "gemini-3.8-flash",
  // Only for local testing against a fake Gemini server
  geminiApiBase: process.env.GEMINI_API_BASE ?? "",
  // Email is optional: without SMTP_HOST, notifications stay in the app only.
  smtpHost: process.env.SMTP_HOST ?? "",
  smtpPort: Number(process.env.SMTP_PORT ?? 587),
  smtpSecure: process.env.SMTP_SECURE === "true",
  smtpUser: process.env.SMTP_USER ?? "",
  smtpPass: process.env.SMTP_PASS ?? "",
  mailFrom: process.env.MAIL_FROM ?? "CaterPro <no-reply@caterpro.com>",
};

// Where Stripe sends customers back to. The first CLIENT_URL is the main site.
export const clientUrl = env.clientUrls[0] ?? "http://localhost:3000";
