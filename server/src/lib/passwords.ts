import { randomBytes } from "crypto";
import bcrypt from "bcrypt";
import { z } from "zod";

// The local-dev seed password. It's printed in a public README, so no real account may use it.
export const PUBLIC_DEV_PASSWORD = "password123";

// bcrypt only reads the first 72 bytes, so anything longer would be silently truncated.
export const passwordSchema = z
  .string()
  .min(8, "Password must be at least 8 characters")
  .refine((p) => Buffer.byteLength(p) <= 72, "Password is too long (72 characters at most)")
  .refine((p) => p !== PUBLIC_DEV_PASSWORD, "That password is publicly known. Choose a different one");

export function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, 10);
}

export function generatePassword(): string {
  return randomBytes(15).toString("base64url");
}
