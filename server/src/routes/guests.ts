import { Router } from "express";
import { z } from "zod";
import { authenticate, authorize } from "../middleware/auth";
import { withTableHoldLock } from "../lib/tableLock";
import { recomputeAutoTags } from "../lib/guestTags";

const router = Router();

router.use(authenticate);

// Include just the most recent reservation so list views can show "last visit" without a
// second round trip per guest.
const withLastReservation = {
  reservations: { orderBy: { dateTime: "desc" as const }, take: 1 },
};

// Used both by the reservation form's guest search-or-create step and the Guestbook directory
// (browsing with no search term returns everyone, most recently added first).
router.get("/", async (req, res) => {
  const search = typeof req.query.search === "string" ? req.query.search.trim() : "";

  const guests = await req.db.guest.findMany({
    where: {
      deletedAt: null,
      ...(search
        ? {
            OR: [
              { firstName: { contains: search, mode: "insensitive" } },
              { lastName: { contains: search, mode: "insensitive" } },
              { phone: { contains: search, mode: "insensitive" } },
              { email: { contains: search, mode: "insensitive" } },
            ],
          }
        : {}),
    },
    include: withLastReservation,
    orderBy: search ? { lastName: "asc" } : { createdAt: "desc" },
    take: search ? 10 : 100,
  });
  res.json(guests);
});

const createGuestSchema = z.object({
  firstName: z.string().min(1),
  lastName: z.string().min(1),
  phone: z.string().optional(),
  email: z.string().email().optional().or(z.literal("")),
});

router.post("/", async (req, res) => {
  const parsed = createGuestSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0].message });
  }
  const { firstName, lastName, phone, email } = parsed.data;
  const guest = await req.db.guest.create({
    data: { restaurantId: req.restaurant.id, firstName, lastName, phone: phone || null, email: email || null },
  });
  res.status(201).json(guest);
});

router.get("/:id", async (req, res) => {
  const guest = await req.db.guest.findFirst({
    where: { id: req.params.id, deletedAt: null },
    include: {
      reservations: {
        include: { table: true, combination: { include: { tables: { orderBy: { number: "asc" } } } } },
        orderBy: { dateTime: "desc" },
      },
    },
  });
  if (!guest) {
    return res.status(404).json({ error: "Guest not found" });
  }
  res.json(guest);
});

// Month/day only — deliberately no year, since a birthday/anniversary reminder recurs every year.
const MMDD_REGEX = /^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

const contactField = z
  .string()
  .trim()
  .max(200)
  .nullable()
  .transform((v) => v || null);

const updateGuestSchema = z.object({
  firstName: z.string().trim().min(1, "First name is required").max(100).optional(),
  lastName: z.string().trim().min(1, "Last name is required").max(100).optional(),
  phone: contactField.optional(),
  email: contactField.refine((v) => v === null || z.string().email().safeParse(v).success, "Enter a valid email").optional(),
  tags: z.array(z.string().min(1)).optional(),
  notes: z.string().optional(),
  specialOccasion: z.string().trim().max(100).nullable().optional(),
  specialOccasionDate: z.string().regex(MMDD_REGEX, "specialOccasionDate must be MM-DD").nullable().optional(),
});

// Open to every role — Hosts and Managers both maintain the guestbook per the product brief.
router.patch("/:id", async (req, res) => {
  const parsed = updateGuestSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0].message });
  }
  try {
    const guest = await req.db.guest.update({ where: { id: req.params.id, deletedAt: null }, data: parsed.data });
    res.json(guest);
  } catch {
    res.status(404).json({ error: "Guest not found" });
  }
});

const mergeSchema = z.object({ duplicateId: z.string().uuid() });

const joinNotes = (...notes: (string | null)[]) => notes.filter(Boolean).join("\n\n") || null;

// Folds a duplicate profile into this one: its visits, counts, tags and notes move here, and any
// contact detail this profile lacks is filled in. This profile's own details win. The duplicate is
// then removed, so it's a manager's call.
router.post("/:id/merge", authorize("ADMIN", "MANAGER"), async (req, res) => {
  const parsed = mergeSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0].message });
  }
  const { duplicateId } = parsed.data;
  if (duplicateId === req.params.id) {
    return res.status(400).json({ error: "Choose a different guest to merge" });
  }
  // The booking lock: visits and counts must not change between reading and moving them.
  const merged = await withTableHoldLock(req.db, req.restaurant.id, async (tx) => {
    const [keep, dupe] = await Promise.all(
      [req.params.id, duplicateId].map((id) => tx.guest.findFirst({ where: { id, deletedAt: null } })),
    );
    if (!keep || !dupe) return null;
    await tx.reservation.updateMany({ where: { guestId: dupe.id }, data: { guestId: keep.id } });
    await tx.guest.update({
      where: { id: keep.id },
      data: {
        phone: keep.phone ?? dupe.phone,
        email: keep.email ?? dupe.email,
        visitCount: keep.visitCount + dupe.visitCount,
        noShowCount: keep.noShowCount + dupe.noShowCount,
        cancellationCount: keep.cancellationCount + dupe.cancellationCount,
        tags: [...new Set([...keep.tags, ...dupe.tags])],
        notes: joinNotes(keep.notes, dupe.notes),
        // Taken as a pair, so one guest's date never ends up beside the other's occasion.
        ...(keep.specialOccasion || keep.specialOccasionDate
          ? {}
          : { specialOccasion: dupe.specialOccasion, specialOccasionDate: dupe.specialOccasionDate }),
      },
    });
    await tx.guest.delete({ where: { id: dupe.id } });
    await recomputeAutoTags(tx, keep.id);
    return tx.guest.findUnique({ where: { id: keep.id } });
  });
  if (!merged) return res.status(404).json({ error: "Guest not found" });
  res.json(merged);
});

// Erases everything that identifies the guest, as a privacy request requires, while past visits stay
// in the reports as "Deleted guest". Can't be undone, so it's a manager's call.
router.delete("/:id", authorize("ADMIN", "MANAGER"), async (req, res) => {
  const result = await withTableHoldLock(req.db, req.restaurant.id, async (tx) => {
    const guest = await tx.guest.findFirst({ where: { id: req.params.id, deletedAt: null } });
    if (!guest) return { error: "Guest not found", status: 404 };
    const active = await tx.reservation.count({ where: { guestId: guest.id, status: { in: ["BOOKED", "SEATED"] } } });
    if (active > 0) {
      return { error: "This guest still has an open booking. Cancel or complete it first", status: 409 };
    }
    await tx.reservation.updateMany({
      where: { guestId: guest.id },
      data: { tags: [], generalNote: null, offerNote: null, foodDrinkNote: null, seatingNote: null },
    });
    await tx.guest.update({
      where: { id: guest.id },
      data: {
        firstName: "Deleted",
        lastName: "guest",
        phone: null,
        email: null,
        tags: [],
        autoTags: [],
        notes: null,
        specialOccasion: null,
        specialOccasionDate: null,
        deletedAt: new Date(),
      },
    });
    return null;
  });
  if (result) return res.status(result.status).json({ error: result.error });
  res.status(204).send();
});

// Stub — see NOTES.md. Same pattern as POST /api/tables/:id/notify: no real SMS/email provider
// is wired up for this MVP, so nothing actually leaves the server.
router.post("/:id/notify", async (req, res) => {
  const guest = await req.db.guest.findFirst({ where: { id: req.params.id, deletedAt: null } });
  if (!guest) {
    return res.status(404).json({ error: "Guest not found" });
  }
  res.json({ success: true, message: `(stub) ${guest.firstName} ${guest.lastName} would be messaged here.` });
});

export default router;
