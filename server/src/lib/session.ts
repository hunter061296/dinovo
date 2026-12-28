import type { User } from "@prisma/client";
import { verifyToken, type AuthTokenPayload } from "./jwt";
import { prisma } from "./prisma";

// Resolves a JWT to the account as it is right now. The database is the authority on every request
// and socket handshake, so deactivating someone, changing their role, or changing their password
// takes effect immediately instead of whenever their token expires. Returns null for an account
// that's gone or deactivated, or a token issued before its last tokenVersion bump; throws if the
// token itself is invalid or expired.
export async function resolveSession(token: string): Promise<AuthTokenPayload | null> {
  const payload = verifyToken(token);
  const user = await prisma.user.findUnique({ where: { id: payload.sub } });
  // Tokens issued before tokenVersion existed don't carry one; they count as version 0.
  if (!user || !user.isActive || (payload.tokenVersion ?? 0) !== user.tokenVersion) return null;
  return sessionPayload(user);
}

export function sessionPayload(user: User): AuthTokenPayload {
  return { sub: user.id, email: user.email, name: user.name, role: user.role, tokenVersion: user.tokenVersion };
}
