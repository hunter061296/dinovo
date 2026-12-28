import { Request, Response, NextFunction } from "express";
import jwt from "jsonwebtoken";
import { Role } from "@prisma/client";
import type { AuthTokenPayload } from "../lib/jwt";
import { resolveSession } from "../lib/session";

declare global {
  namespace Express {
    interface Request {
      user?: AuthTokenPayload;
    }
  }
}

export async function authenticate(req: Request, res: Response, next: NextFunction) {
  const header = req.headers.authorization;
  const token = header?.startsWith("Bearer ") ? header.slice("Bearer ".length) : null;

  if (!token) {
    return res.status(401).json({ error: "Missing authentication token" });
  }

  let user: AuthTokenPayload | null;
  try {
    user = await resolveSession(token);
  } catch (err) {
    // Only a bad token means "signed out". A database hiccup must surface as a 500, or the client
    // would throw away a perfectly good session.
    if (err instanceof jwt.JsonWebTokenError) return res.status(401).json({ error: "Invalid or expired token" });
    throw err;
  }
  if (!user) return res.status(401).json({ error: "Invalid session" });
  req.user = user;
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
