import { Router } from "express";
import bcrypt from "bcrypt";
import rateLimit from "express-rate-limit";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { signToken } from "../lib/jwt";
import { authenticate } from "../middleware/auth";
import { sessionPayload } from "../lib/session";
import { hashPassword, passwordSchema } from "../lib/passwords";
import { disconnectUser } from "../lib/socket";

const router = Router();

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

// Slows down password guessing. Counted per account rather than per address: behind the host's proxy
// every restaurant can appear to share one address, so an address limit would let one restaurant's
// typos lock out another. Only failed attempts count.
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  keyGenerator: (req) => (typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : "no-email"),
  message: { error: "Too many login attempts for this account. Please try again in a few minutes." },
});

router.post("/login", loginLimiter, async (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "Invalid email or password format" });
  }
  const { email, password } = parsed.data;

  const user = await prisma.user.findUnique({ where: { email } });
  // Deliberately vague error for both "no such user" and "wrong password" to avoid leaking which emails exist.
  if (!user || !user.isActive) {
    return res.status(401).json({ error: "Invalid credentials" });
  }

  const valid = await bcrypt.compare(password, user.passwordHash);
  if (!valid) {
    return res.status(401).json({ error: "Invalid credentials" });
  }

  const token = signToken(sessionPayload(user));
  res.json({
    token,
    user: { id: user.id, email: user.email, name: user.name, role: user.role, isPlatformAdmin: user.isPlatformAdmin },
  });
});

router.get("/me", authenticate, async (req, res) => {
  const { sub, email, name, role } = req.user!;
  res.json({ id: sub, email, name, role, isPlatformAdmin: req.isPlatformAdmin });
});

const changePasswordSchema = z.object({ currentPassword: z.string().min(1), newPassword: passwordSchema });

// Per account, so a borrowed unlocked tablet can't be used to guess the current password.
const changePasswordLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => req.user!.sub,
  message: { error: "Too many attempts. Please try again in a few minutes." },
});

// Signs the user out everywhere else, and returns a fresh token so this device stays signed in.
router.post("/change-password", authenticate, changePasswordLimiter, async (req, res) => {
  const parsed = changePasswordSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0].message });
  }
  const { currentPassword, newPassword } = parsed.data;
  const user = await prisma.user.findUniqueOrThrow({ where: { id: req.user!.sub } });
  // 400 rather than 401: the client treats any 401 as "session over" and bounces to login.
  if (!(await bcrypt.compare(currentPassword, user.passwordHash))) {
    return res.status(400).json({ error: "Current password is incorrect" });
  }
  if (currentPassword === newPassword) {
    return res.status(400).json({ error: "The new password must be different from the current one" });
  }
  const updated = await prisma.user.update({
    where: { id: user.id },
    data: { passwordHash: await hashPassword(newPassword), tokenVersion: { increment: 1 } },
  });
  disconnectUser(user.id);
  res.json({ token: signToken(sessionPayload(updated)) });
});

export default router;
