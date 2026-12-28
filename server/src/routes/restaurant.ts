import { Router } from "express";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { authenticate, authorize } from "../middleware/auth";
import { ISO_DATE_REGEX, addDaysToISODate, isValidTimezone, todayISODate } from "../lib/time";

const router = Router();

router.use(authenticate);

// Read for every role — the header shows the name, and the timezone banner compares the device's
// clock with the restaurant's.
router.get("/", (req, res) => {
  res.json(req.restaurant);
});

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullable()
    .transform((v) => v || null);

export const restaurantNameSchema = z.string().trim().min(1, "Enter the restaurant's name").max(100);
export const timezoneSchema = z.string().refine(isValidTimezone, "Choose a valid timezone");

const updateSchema = z
  .object({
    name: restaurantNameSchema,
    timezone: timezoneSchema,
    phone: optionalText(40),
    address: optionalText(300),
    // http(s) only: this becomes a link guests can click, so "javascript:" must not get in.
    website: optionalText(300).refine((v) => v === null || /^https?:\/\/\S+$/i.test(v), "The website must start with https:// or http://"),
    maxAdvanceDays: z.number().int().min(1).max(730),
    slug: z
      .string()
      .trim()
      .toLowerCase()
      .max(60)
      .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "The page address can only use letters, numbers and single dashes"),
    onlineBooking: z.boolean(),
    onlineMinNoticeMinutes: z.number().int().min(0).max(7 * 24 * 60),
    onlineMaxPartySize: z.number().int().min(1).max(50),
  })
  .partial();

router.patch("/", authorize("ADMIN", "MANAGER"), async (req, res) => {
  const parsed = updateSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0].message });
  }
  const { slug, onlineBooking } = parsed.data;
  if (onlineBooking && !(slug ?? req.restaurant.slug)) {
    return res.status(400).json({ error: "Choose an address for your booking page first" });
  }
  try {
    res.json(await req.db.restaurant.update({ where: { id: req.restaurant.id }, data: parsed.data }));
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      return res.status(409).json({ error: "Another restaurant already uses that page address" });
    }
    throw err;
  }
});

// Closed days from today on. Past ones have no effect on anything.
router.get("/closures", async (req, res) => {
  const closures = await req.db.closure.findMany({
    where: { date: { gte: todayISODate(req.restaurant.timezone) } },
    orderBy: { date: "asc" },
  });
  res.json(closures);
});

const closureSchema = z.object({
  date: z
    .string()
    .regex(ISO_DATE_REGEX, "Choose a date")
    // Rejects dates like 2027-02-31, which would otherwise be stored and never match a real day.
    .refine((d) => !Number.isNaN(Date.parse(d)) && addDaysToISODate(d, 0) === d, "Choose a real date"),
  reason: z.string().trim().max(200).optional(),
});

router.post("/closures", authorize("ADMIN", "MANAGER"), async (req, res) => {
  const parsed = closureSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0].message });
  }
  const { date, reason } = parsed.data;
  if (date < todayISODate(req.restaurant.timezone)) {
    return res.status(400).json({ error: "That date has already passed" });
  }
  if (await req.db.closure.findFirst({ where: { date } })) {
    return res.status(409).json({ error: "That day is already marked as closed" });
  }
  const closure = await req.db.closure.create({ data: { restaurantId: req.restaurant.id, date, reason: reason || null } });
  res.status(201).json(closure);
});

router.delete("/closures/:id", authorize("ADMIN", "MANAGER"), async (req, res) => {
  await req.db.closure.delete({ where: { id: req.params.id } });
  res.status(204).send();
});

export default router;
