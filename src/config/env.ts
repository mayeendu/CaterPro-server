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
};
