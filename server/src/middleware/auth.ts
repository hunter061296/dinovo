import { Request, Response, NextFunction } from "express";
import jwt from "jsonwebtoken";
import { Restaurant, Role } from "@prisma/client";
import type { AuthTokenPayload } from "../lib/jwt";
import { resolveSession, type Session } from "../lib/session";
import { restaurantDb, type RestaurantDb } from "../lib/tenant";

declare global {
  namespace Express {
    interface Request {
      user?: AuthTokenPayload;
      isPlatformAdmin?: boolean;
      // Set together with `user`; only read these behind `authenticate`. `db` sees this restaurant's
      // records and no others (lib/tenant.ts).
      restaurant: Restaurant;
      db: RestaurantDb;
    }
  }
}

export async function authenticate(req: Request, res: Response, next: NextFunction) {
  const header = req.headers.authorization;
  const token = header?.startsWith("Bearer ") ? header.slice("Bearer ".length) : null;

  if (!token) {
    return res.status(401).json({ error: "Missing authentication token" });
  }

  let session: Session | null;
  try {
    session = await resolveSession(token);
  } catch (err) {
    // Only a bad token means "signed out". A database hiccup must surface as a 500, or the client
    // would throw away a perfectly good session.
    if (err instanceof jwt.JsonWebTokenError) return res.status(401).json({ error: "Invalid or expired token" });
    throw err;
  }
  if (!session) return res.status(401).json({ error: "Invalid session" });
  req.user = session.user;
  req.isPlatformAdmin = session.isPlatformAdmin;
  req.restaurant = session.restaurant;
  req.db = restaurantDb(session.restaurant.id);
  next();
}

// Generic over the route's params type so a route like `router.patch("/:id", authorize(...), handler)`
// still infers `req.params.id` as a string in `handler` (a fixed `Request` here would widen it).
export function authorize(...roles: Role[]) {
  return <P>(req: Request<P>, res: Response, next: NextFunction) => {
    if (!req.user) {
      return res.status(401).json({ error: "Not authenticated" });
    }
    if (!roles.includes(req.user.role)) {
      return res.status(403).json({ error: "Insufficient permissions" });
    }
    next();
  };
}

// For the people who run Dinovo itself, not a restaurant's own admins.
export function requirePlatformAdmin(req: Request, res: Response, next: NextFunction) {
  if (!req.isPlatformAdmin) return res.status(403).json({ error: "Insufficient permissions" });
  next();
}
