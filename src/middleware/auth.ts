import type { Request, RequestHandler } from "express";
import { createRemoteJWKSet, jwtVerify, errors as joseErrors } from "jose";
import { ObjectId } from "mongodb";
import { env } from "../config/env.js";
import { getDB } from "../config/db.js";
import { ApiError } from "./errorHandler.js";

export const ROLES = ["customer", "manager", "admin"] as const;
export type Role = (typeof ROLES)[number];

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: Role;
  status: "active" | "inactive";
  image?: string | null;
}

// Adds req.user. Declared here, not in a separate .d.ts, because builds that start from the entry file (Vercel) only
// see types reachable through imports, and every route that reads req.user imports this module.
declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

// BetterAuth publishes its public signing keys here; jose caches them.
const JWKS = createRemoteJWKSet(new URL("/api/auth/jwks", env.betterAuthUrl));

// Verifies the BetterAuth JWT, then loads the user from the database so role and status are always current.
async function authenticate(req: Request): Promise<AuthUser> {
  const header = req.headers.authorization;
  if (!header?.startsWith("Bearer ")) throw new ApiError(401, "Authentication required");

  let subject: string | undefined;
  try {
    const { payload } = await jwtVerify(header.slice(7), JWKS, {
      issuer: env.betterAuthUrl,
      audience: env.betterAuthUrl,
    });
    subject = payload.sub;
  } catch (err) {
    if (err instanceof joseErrors.JWTExpired) throw new ApiError(401, "Session token expired");
    throw new ApiError(401, "Invalid session token");
  }
  if (!subject || !ObjectId.isValid(subject)) throw new ApiError(401, "Invalid session token");

  const user = await getDB().collection("user").findOne({ _id: new ObjectId(subject) });
  if (!user) throw new ApiError(401, "Account not found");
  if (user.status === "inactive") throw new ApiError(403, "Your account has been deactivated");

  return {
    id: user._id.toString(),
    email: user.email,
    name: user.name,
    role: ROLES.includes(user.role) ? user.role : "customer",
    status: user.status ?? "active",
    image: user.image ?? null,
  };
}

export const verifyToken: RequestHandler = async (req, _res, next) => {
  req.user = await authenticate(req);
  next();
};

// For public routes that show more to signed-in owners or admins. A missing token is fine; a bad one is not.
export const optionalAuth: RequestHandler = async (req, _res, next) => {
  if (req.headers.authorization) req.user = await authenticate(req);
  next();
};

// Use after verifyToken: requireRole("admin") or requireRole("manager", "admin").
export const requireRole =
  (...allowed: Role[]): RequestHandler =>
  (req, _res, next) => {
    if (!req.user) throw new ApiError(401, "Authentication required");
    if (!allowed.includes(req.user.role)) {
      throw new ApiError(403, "You don't have permission to do this");
    }
    next();
  };
