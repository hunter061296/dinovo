import { randomBytes } from "crypto";
import { Router } from "express";
import rateLimit from "express-rate-limit";
import { z } from "zod";
import type { Restaurant } from "@prisma/client";
import { prisma } from "../lib/prisma";
import { restaurantDb, type ScopedDb } from "../lib/tenant";
import { findOpenSlots } from "../lib/onlineAvailability";
import { emitTo } from "../lib/socket";
import { withTableHoldLock } from "../lib/tableLock";
import { ISO_DATE_REGEX, addDaysToISODate, formatZonedTime, todayISODate, toZonedISODate } from "../lib/time";

// The only routes a guest can reach without signing in. The plain client finds the restaurant (from
// its page address) or the booking (from its secret link); everything after that is scoped. Nothing
// here may reveal who else has booked, or that a guest is already in the guestbook.
const router = Router();

// Contact details this many upcoming online bookings share before they're asked to call instead.
const MAX_UPCOMING_PER_CONTACT = 3;

function findBookable(slug: string): Promise<Restaurant | null> {
  return prisma.restaurant.findFirst({ where: { slug: slug.toLowerCase(), onlineBooking: true } });
}

const publicDetails = (r: Restaurant) => ({ name: r.name, phone: r.phone, address: r.address, website: r.website });

router.get("/restaurants/:slug", async (req, res) => {
  const restaurant = await findBookable(req.params.slug);
  if (!restaurant) return res.status(404).json({ error: "This booking page isn't available" });
  const today = todayISODate(restaurant.timezone);
  res.json({
    ...publicDetails(restaurant),
    maxPartySize: restaurant.onlineMaxPartySize,
    firstDate: today,
    lastDate: addDaysToISODate(today, restaurant.maxAdvanceDays),
  });
});

const isoDate = z
  .string()
  .regex(ISO_DATE_REGEX, "Choose a date")
  .refine((d) => !Number.isNaN(Date.parse(d)) && addDaysToISODate(d, 0) === d, "Choose a real date");

const slotsSchema = z.object({ date: isoDate, partySize: z.coerce.number().int().positive() });

router.get("/restaurants/:slug/slots", async (req, res) => {
  const parsed = slotsSchema.safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const restaurant = await findBookable(req.params.slug);
  if (!restaurant) return res.status(404).json({ error: "This booking page isn't available" });
  const slots = await findOpenSlots(restaurantDb(restaurant.id), restaurant, parsed.data.date, parsed.data.partySize);
  // Not which table: that would show how full the restaurant is.
  res.json(slots.map((s) => ({ minutes: s.minutes, label: formatZonedTime(s.dateTime, restaurant.timezone) })));
});

const digits = (phone: string) => phone.replace(/\D/g, "");

const bookSchema = z.object({
  date: isoDate,
  minutes: z.number().int().min(0).max(1439),
  partySize: z.number().int().positive(),
  firstName: z.string().trim().min(1, "Enter your first name").max(100),
  lastName: z.string().trim().min(1, "Enter your last name").max(100),
  phone: z
    .string()
    .trim()
    .max(40)
    .refine((p) => digits(p).length >= 7, "Enter a valid phone number"),
  email: z.string().trim().max(200).email("Enter a valid email"),
  note: z.string().trim().max(500).optional(),
});

// Caps how much of one restaurant's book a script could fill. Per restaurant, not per address: behind
// the host's proxy different guests can share an address.
const bookLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 60,
  standardHeaders: true,
  legacyHeaders: false,
  skipFailedRequests: true,
  keyGenerator: (req) => String(req.params.slug).toLowerCase(),
  message: { error: "Online booking is very busy right now. Please try again in a few minutes, or call the restaurant." },
});

type Contact = Pick<z.infer<typeof bookSchema>, "firstName" | "lastName" | "phone" | "email">;

// Reuses a guest's profile when the last name and a contact detail both match, so regulars keep
// their history. The stored profile is never changed by what someone types here.
async function findGuest(tx: ScopedDb, c: Contact) {
  const candidates = await tx.guest.findMany({
    where: { deletedAt: null, lastName: { equals: c.lastName, mode: "insensitive" } },
    orderBy: { visitCount: "desc" },
  });
  return candidates.find(
    (g) => g.email?.toLowerCase() === c.email.toLowerCase() || (g.phone && digits(g.phone) === digits(c.phone)),
  );
}

router.post("/restaurants/:slug/bookings", bookLimiter, async (req, res) => {
  const parsed = bookSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const restaurant = await findBookable(String(req.params.slug));
  if (!restaurant) return res.status(404).json({ error: "This booking page isn't available" });
  const { date, minutes, partySize, note, ...contact } = parsed.data;
  const manageToken = randomBytes(24).toString("base64url");

  // Availability is worked out again under the booking lock, so a time that was free when the page
  // loaded can't be taken twice.
  const result = await withTableHoldLock(restaurantDb(restaurant.id), restaurant.id, async (tx) => {
    const slot = (await findOpenSlots(tx, restaurant, date, partySize)).find((s) => s.minutes === minutes);
    if (!slot) return { error: "Sorry, that time was just taken. Please choose another." };

    const existing = await findGuest(tx, contact);
    if (existing) {
      const upcoming = await tx.reservation.findMany({
        where: { guestId: existing.id, source: "ONLINE", status: "BOOKED", dateTime: { gte: new Date() } },
        select: { dateTime: true },
      });
      if (upcoming.some((r) => r.dateTime.getTime() === slot.dateTime.getTime())) {
        return { error: "You already have a booking at that time." };
      }
      if (upcoming.length >= MAX_UPCOMING_PER_CONTACT) {
        return { error: "You already have several upcoming bookings. Please call the restaurant to add another." };
      }
    }
    const guest = existing ?? (await tx.guest.create({ data: { restaurantId: restaurant.id, ...contact } }));
    const reservation = await tx.reservation.create({
      data: {
        restaurantId: restaurant.id,
        guestId: guest.id,
        partySize,
        dateTime: slot.dateTime,
        tableId: slot.tableId,
        combinationId: slot.combinationId,
        shiftId: slot.shiftId,
        generalNote: note || null,
        source: "ONLINE",
        manageToken,
      },
    });
    return { reservation };
  });
  if ("error" in result) return res.status(409).json({ error: result.error });

  announce(restaurant, "reservation:booked-online", result.reservation, `${contact.firstName} ${contact.lastName}`);
  res.status(201).json({ manageToken });
});

function announce(restaurant: Restaurant, event: string, r: { id: string; dateTime: Date; partySize: number }, guestName: string) {
  emitTo(restaurant.id, event, {
    id: r.id,
    guestName,
    partySize: r.partySize,
    date: toZonedISODate(r.dateTime, restaurant.timezone),
    time: formatZonedTime(r.dateTime, restaurant.timezone),
  });
}

const findByToken = (manageToken: string) =>
  prisma.reservation.findUnique({ where: { manageToken }, include: { restaurant: true, guest: true } });

router.get("/bookings/:token", async (req, res) => {
  const r = await findByToken(req.params.token);
  if (!r) return res.status(404).json({ error: "We couldn't find that booking" });
  res.json({
    restaurant: publicDetails(r.restaurant),
    date: toZonedISODate(r.dateTime, r.restaurant.timezone),
    time: formatZonedTime(r.dateTime, r.restaurant.timezone),
    partySize: r.partySize,
    status: r.status,
    canCancel: r.status === "BOOKED" && r.dateTime > new Date(),
  });
});

router.post("/bookings/:token/cancel", async (req, res) => {
  const found = await findByToken(req.params.token);
  if (!found) return res.status(404).json({ error: "We couldn't find that booking" });
  const { restaurant } = found;
  const cancelled = await withTableHoldLock(restaurantDb(restaurant.id), restaurant.id, async (tx) => {
    // Conditional on still being open, so a double tap or a host seating the party can't be undone.
    const { count } = await tx.reservation.updateMany({
      where: { id: found.id, status: "BOOKED", dateTime: { gt: new Date() } },
      data: { status: "CANCELLED" },
    });
    if (count === 0) return false;
    await tx.guest.update({ where: { id: found.guestId }, data: { cancellationCount: { increment: 1 } } });
    return true;
  });
  if (!cancelled) return res.status(409).json({ error: "This booking can no longer be cancelled online. Please call the restaurant." });
  announce(restaurant, "reservation:cancelled-online", found, `${found.guest.firstName} ${found.guest.lastName}`);
  res.json({ ok: true });
});

export default router;
