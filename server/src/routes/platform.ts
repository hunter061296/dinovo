import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { authenticate, requirePlatformAdmin } from "../middleware/auth";
import { hashPassword, passwordSchema } from "../lib/passwords";
import { restaurantNameSchema, timezoneSchema } from "./restaurant";

const router = Router();

// Running Dinovo itself: which restaurants use it, and adding a new one. Uses the plain client
// because it works across restaurants, so it must never return a restaurant's guests or bookings.
router.use(authenticate, requirePlatformAdmin);

const select = { id: true, name: true, timezone: true, createdAt: true, _count: { select: { users: true } } } as const;

router.get("/restaurants", async (_req, res) => {
  res.json(await prisma.restaurant.findMany({ select, orderBy: { createdAt: "asc" } }));
});

const createSchema = z.object({
  name: restaurantNameSchema,
  timezone: timezoneSchema,
  admin: z.object({
    name: z.string().trim().min(1, "Enter the admin's name"),
    email: z.string().email("Enter a valid email"),
    password: passwordSchema,
  }),
});

// Starts empty except for its first admin, who sets up the floor plan, shifts and staff.
router.post("/restaurants", async (req, res) => {
  const parsed = createSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0].message });
  }
  const { name, timezone, admin } = parsed.data;
  if (await prisma.user.findUnique({ where: { email: admin.email } })) {
    return res.status(409).json({ error: "A user with that email already exists" });
  }
  const passwordHash = await hashPassword(admin.password);
  const restaurant = await prisma.restaurant.create({
    data: { name, timezone, users: { create: { name: admin.name, email: admin.email, passwordHash, role: "ADMIN" } } },
    select,
  });
  res.status(201).json(restaurant);
});

export default router;
