import { Router } from "express";
import { z } from "zod";
import { Role } from "@prisma/client";
import { prisma } from "../lib/prisma";
import { authenticate, authorize } from "../middleware/auth";
import { hashPassword, passwordSchema } from "../lib/passwords";
import { disconnectUser } from "../lib/socket";

const router = Router();

// Only Admins manage accounts — Managers and Hosts are provisioned, not self-registered.
router.use(authenticate, authorize("ADMIN"));

router.get("/", async (_req, res) => {
  const users = await prisma.user.findMany({
    select: { id: true, email: true, name: true, role: true, isActive: true, createdAt: true },
    orderBy: { createdAt: "asc" },
  });
  res.json(users);
});

const createUserSchema = z.object({
  email: z.string().email(),
  password: passwordSchema,
  name: z.string().min(1),
  role: z.nativeEnum(Role),
});

router.post("/", async (req, res) => {
  const parsed = createUserSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0].message });
  }
  const { email, password, name, role } = parsed.data;

  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing) {
    return res.status(409).json({ error: "A user with that email already exists" });
  }

  const passwordHash = await hashPassword(password);
  const user = await prisma.user.create({
    data: { email, passwordHash, name, role },
    select: { id: true, email: true, name: true, role: true, isActive: true, createdAt: true },
  });
  res.status(201).json(user);
});

const updateUserSchema = z.object({
  name: z.string().min(1).optional(),
  role: z.nativeEnum(Role).optional(),
  isActive: z.boolean().optional(),
  // An admin resetting a forgotten password. Your own goes through POST /auth/change-password,
  // which asks for the current one.
  password: passwordSchema.optional(),
});

router.patch("/:id", async (req, res) => {
  const parsed = updateUserSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0].message });
  }
  if (req.params.id === req.user!.sub && parsed.data.isActive === false) {
    return res.status(400).json({ error: "You cannot deactivate your own account" });
  }

  if (req.params.id === req.user!.sub && parsed.data.password !== undefined) {
    return res.status(400).json({ error: "Use Change password to change your own password" });
  }

  const { password, ...fields } = parsed.data;
  // Either one ends the user's existing sessions, including after a later reactivation.
  const endSessions = password !== undefined || fields.isActive === false;
  const passwordHash = password !== undefined ? await hashPassword(password) : undefined;
  try {
    const user = await prisma.user.update({
      where: { id: req.params.id },
      data: { ...fields, passwordHash, ...(endSessions ? { tokenVersion: { increment: 1 } } : {}) },
      select: { id: true, email: true, name: true, role: true, isActive: true, createdAt: true },
    });
    if (endSessions) disconnectUser(user.id);
    res.json(user);
  } catch {
    res.status(404).json({ error: "User not found" });
  }
});

export default router;
