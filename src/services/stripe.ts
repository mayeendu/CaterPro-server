import Stripe from "stripe";
import { env } from "../config/env.js";

let client: Stripe | null = null;

// Returns null when no secret key is set, so routes can answer "payment isn't set up" instead of crashing.
export function getStripe(): Stripe | null {
  if (!env.stripeSecretKey) return null;
  if (!client) {
    const base = env.stripeApiBase ? new URL(env.stripeApiBase) : null;
    client = new Stripe(env.stripeSecretKey, {
      maxNetworkRetries: 2,
      ...(base && {
        host: base.hostname,
        port: Number(base.port || (base.protocol === "https:" ? 443 : 80)),
        protocol: base.protocol.replace(":", "") as "http" | "https",
      }),
    });
  }
  return client;
}

export const toMinorUnits = (taka: number) => Math.round(taka * 100);
