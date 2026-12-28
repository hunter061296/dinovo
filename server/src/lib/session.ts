import type { Restaurant, User } from "@prisma/client";
import { verifyToken, type AuthTokenPayload } from "./jwt";
import { prisma } from "./prisma";

export interface Session {
  user: AuthTokenPayload;
  restaurant: Restaurant;
  isPlatformAdmin: boolean;
}

// Resolves a JWT to the account as it is right now. The database is the authority on every request
// and socket handshake, so deactivating someone, changing their role, or changing their password
// takes effect immediately instead of whenever their token expires. Returns null for an account
// that's gone or deactivated, or a token issued before its last tokenVersion bump; throws if the
// token itself is invalid or expired. The restaurant always comes from the account, never from the
// token or the request, so there is nothing a caller can change to reach another one.
export async function resolveSession(token: string): Promise<Session | null> {
  const payload = verifyToken(token);
  const user = await prisma.user.findUnique({ where: { id: payload.sub }, include: { restaurant: true } });
  // Tokens issued before tokenVersion existed don't carry one; they count as version 0.
  if (!user || !user.isActive || (payload.tokenVersion ?? 0) !== user.tokenVersion) return null;
  return { user: sessionPayload(user), restaurant: user.restaurant, isPlatformAdmin: user.isPlatformAdmin };
}

export function sessionPayload(user: User): AuthTokenPayload {
  return { sub: user.id, email: user.email, name: user.name, role: user.role, tokenVersion: user.tokenVersion };
}
