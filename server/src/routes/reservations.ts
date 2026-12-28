import { Router } from "express";
import { z } from "zod";
import { Prisma, ReservationStatus } from "@prisma/client";
import { authenticate } from "../middleware/auth";
import { checkBookingTime } from "../lib/bookingRules";
import { findShiftForDateTime } from "../lib/shiftMatch";
import { checkPacingCap } from "../lib/pacing";
import { findConflict, conflictMessage, occupiedTableIds, MAX_DURATION_MINUTES } from "../lib/tableAvailability";
import type { ScopedDb } from "../lib/tenant";
import { withTableHoldLock } from "../lib/tableLock";
import { recomputeAutoTags } from "../lib/guestTags";
import { emitTo } from "../lib/socket";
import { ISO_DATE_REGEX, zonedDayBounds } from "../lib/time";
import { loadTurnTimes, reservationDuration, type TurnTimeRule } from "../lib/turnTimes";
import { planStatusTransition } from "../lib/reservationStatus";

const router = Router();

router.use(authenticate);

const include = {
  guest: true,
  table: true,
  shift: true,
  combination: { include: { tables: { orderBy: { number: "asc" } } } },
} as const satisfies Prisma.ReservationInclude;

type ReservationWithRelations = Prisma.ReservationGetPayload<{ include: typeof include }>;

// Every response carries the duration the party actually holds its table(s) for — the grid view
// draws bars from it, and it's the same number the conflict check uses.
function withDuration(r: ReservationWithRelations, rules: TurnTimeRule[]) {
  return { ...r, effectiveDurationMinutes: reservationDuration(rules, r) };
}

const OCCUPYING: ReservationStatus[] = ["BOOKED", "SEATED"];

router.get("/", async (req, res) => {
  const dateParam = typeof req.query.date === "string" ? req.query.date : null;
  if (!dateParam || !ISO_DATE_REGEX.test(dateParam)) {
    return res.status(400).json({ error: "date query param is required (YYYY-MM-DD)" });
  }
  // The restaurant's calendar day, not the server's (lib/time.ts).
  const { start, end } = zonedDayBounds(dateParam, req.restaurant.timezone);

  const [reservations, rules] = await Promise.all([
    req.db.reservation.findMany({
      where: { dateTime: { gte: start, lt: end } },
      include,
      orderBy: { dateTime: "asc" },
    }),
    loadTurnTimes(req.db),
  ]);
  res.json(reservations.map((r) => withDuration(r, rules)));
});

const newGuestSchema = z.object({
  firstName: z.string().min(1),
  lastName: z.string().min(1),
  phone: z.string().optional(),
  email: z.string().email().optional().or(z.literal("")),
});

const durationSchema = z.number().int().min(15).max(MAX_DURATION_MINUTES);

const createReservationSchema = z
  .object({
    guestId: z.string().uuid().optional(),
    newGuest: newGuestSchema.optional(),
    partySize: z.number().int().positive(),
    dateTime: z.coerce.date(),
    tableId: z.string().uuid().nullable().optional(),
    combinationId: z.string().uuid().nullable().optional(),
    durationMinutes: durationSchema.nullable().optional(),
    tags: z.array(z.string().min(1)).optional(),
    generalNote: z.string().optional(),
    offerNote: z.string().optional(),
    foodDrinkNote: z.string().optional(),
    seatingNote: z.string().optional(),
    excludeFromPacing: z.boolean().optional(),
    // Staff have seen the "outside opening hours" style warning and want the booking anyway.
    confirmed: z.boolean().optional(),
  })
  .refine((data) => data.guestId || data.newGuest, {
    message: "Either guestId or newGuest is required",
  });

type Assignment = { tableId: string | null; combinationId: string | null; tableIds: string[] };

// Resolves a requested table or combination into what gets stored plus every table it occupies.
// A combination stores its lowest-numbered table as `tableId` (see schema comment). Returns an
// error string for an id that doesn't exist, rather than letting the insert hit a foreign key.
async function resolveAssignment(
  tx: ScopedDb,
  tableId: string | null,
  combinationId: string | null,
): Promise<Assignment | string> {
  if (combinationId) {
    const combination = await tx.tableCombination.findUnique({
      where: { id: combinationId },
      include: { tables: { orderBy: { number: "asc" } } },
    });
    if (!combination || combination.tables.length === 0) return "Table combination not found";
    return { tableId: combination.tables[0].id, combinationId, tableIds: combination.tables.map((t) => t.id) };
  }
  if (tableId) {
    const table = await tx.restaurantTable.findUnique({ where: { id: tableId } });
    if (!table) return "Table not found";
    return { tableId, combinationId: null, tableIds: [tableId] };
  }
  return { tableId: null, combinationId: null, tableIds: [] };
}

router.post("/", async (req, res) => {
  const parsed = createReservationSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0].message });
  }
  const { partySize, dateTime, durationMinutes, tags, generalNote, offerNote, foodDrinkNote, seatingNote, excludeFromPacing } =
    parsed.data;

  if (parsed.data.guestId) {
    const guest = await req.db.guest.findFirst({ where: { id: parsed.data.guestId, deletedAt: null } });
    if (!guest) return res.status(400).json({ error: "Guest not found" });
  }

  const problem = await checkBookingTime(req.db, req.restaurant, dateTime, parsed.data.confirmed ?? false);
  if (problem) {
    const { status, ...body } = problem;
    return res.status(status).json(body);
  }

  // Checking for a conflict and saving are one step — see lib/tableLock.ts.
  const result = await withTableHoldLock(req.db, req.restaurant.id, async (tx) => {
    const assignment = await resolveAssignment(tx, parsed.data.tableId ?? null, parsed.data.combinationId ?? null);
    if (typeof assignment === "string") return { error: assignment, status: 400 };

    const [shift, rules] = await Promise.all([findShiftForDateTime(tx, req.restaurant.timezone, dateTime), loadTurnTimes(tx)]);
    const duration = reservationDuration(rules, { partySize, shiftId: shift?.id ?? null, durationMinutes: durationMinutes ?? null });

    const conflict = await findConflict(tx, { tableIds: assignment.tableIds, start: dateTime, durationMinutes: duration });
    if (conflict) {
      return { error: conflictMessage(conflict, req.restaurant.timezone), status: 409 };
    }

    let guestId = parsed.data.guestId;
    if (!guestId && parsed.data.newGuest) {
      const g = parsed.data.newGuest;
      const guest = await tx.guest.create({
        data: { restaurantId: req.restaurant.id, firstName: g.firstName, lastName: g.lastName, phone: g.phone || null, email: g.email || null },
      });
      guestId = guest.id;
    }

    const reservation = await tx.reservation.create({
      data: {
        restaurantId: req.restaurant.id,
        guestId: guestId!,
        partySize,
        dateTime,
        tableId: assignment.tableId,
        combinationId: assignment.combinationId,
        durationMinutes: durationMinutes ?? null,
        shiftId: shift?.id,
        tags,
        generalNote,
        offerNote,
        foodDrinkNote,
        seatingNote,
        excludeFromPacing,
        createdById: req.user!.sub,
      },
      include,
    });
    return { reservation, shift, rules };
  });
  if ("error" in result) return res.status(result.status!).json({ error: result.error });
  const { reservation, shift, rules } = result;

  // The reservation now exists, so leave it out of the slot's existing covers — otherwise its own
  // party is counted twice (once as "existing", once as the new party).
  const cap = await checkPacingCap(req.db, req.restaurant.timezone, { dateTime, partySize, shiftId: shift?.id, excludeId: reservation.id, excludeFromPacing });
  if (cap.overCap) {
    console.warn(`[pacing] reservation ${reservation.id} exceeds cap: ${cap.capDetail}`);
  }
  res.status(201).json({ ...withDuration(reservation, rules), overCap: cap.overCap, capDetail: cap.capDetail });
});

const updateReservationSchema = z.object({
  partySize: z.number().int().positive().optional(),
  dateTime: z.coerce.date().optional(),
  tableId: z.string().uuid().nullable().optional(),
  combinationId: z.string().uuid().nullable().optional(),
  durationMinutes: durationSchema.nullable().optional(),
  tags: z.array(z.string().min(1)).optional(),
  generalNote: z.string().optional(),
  offerNote: z.string().optional(),
  foodDrinkNote: z.string().optional(),
  seatingNote: z.string().optional(),
  excludeFromPacing: z.boolean().optional(),
  status: z.nativeEnum(ReservationStatus).optional(),
  // Staff have seen the "outside opening hours" style warning and want the booking anyway.
  confirmed: z.boolean().optional(),
});

router.patch("/:id", async (req, res) => {
  const parsed = updateReservationSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0].message });
  }
  const body = parsed.data;

  // The whole read-check-write runs under the lock, so two edits to the same reservation can't
  // overwrite each other either (lib/tableLock.ts).
  const result = await withTableHoldLock(req.db, req.restaurant.id, async (tx) => {
    const existing = await tx.reservation.findUnique({ where: { id: req.params.id }, include });
    if (!existing) {
      return { error: "Reservation not found", status: 404 };
    }

    // Compared by value: the edit form re-sends the time on every save, and a note added to an old
    // booking shouldn't be questioned.
    if (body.dateTime && body.dateTime.getTime() !== existing.dateTime.getTime()) {
      const problem = await checkBookingTime(tx, req.restaurant, body.dateTime, body.confirmed ?? false);
      if (problem) return problem;
    }

    // Table assignment: a combination wins; a plain tableId clears any combination; neither keeps
    // what's there.
    let assignment: Assignment = {
      tableId: existing.tableId,
      combinationId: existing.combinationId,
      tableIds: occupiedTableIds(existing),
    };
    if (body.combinationId !== undefined || body.tableId !== undefined) {
      const resolved =
        body.combinationId !== undefined && body.combinationId !== null
          ? await resolveAssignment(tx, null, body.combinationId)
          : await resolveAssignment(tx, body.tableId !== undefined ? body.tableId : existing.tableId, null);
      if (typeof resolved === "string") return { error: resolved, status: 400 };
      assignment = resolved;
    }

    const rules = await loadTurnTimes(tx);
    const dateTime = body.dateTime ?? existing.dateTime;
    const partySize = body.partySize ?? existing.partySize;
    const status = body.status ?? existing.status;
    // Re-resolve the shift whenever the time changes, so pacing/reporting/turn times stay accurate.
    const shiftId = body.dateTime ? ((await findShiftForDateTime(tx, req.restaurant.timezone, body.dateTime))?.id ?? null) : existing.shiftId;
    const durationMinutes = body.durationMinutes !== undefined ? body.durationMinutes : existing.durationMinutes;

    // A table can't literally seat two parties at once, so this blocks the save (unlike the pacing
    // cap below, which only warns). Re-checked whenever anything that decides which tables are held,
    // or for how long, actually changes — including reinstating a cancelled reservation. Compared by
    // value, since the edit form re-sends every field on every save (a note edit shouldn't re-check).
    const reinstating = !OCCUPYING.includes(existing.status) && OCCUPYING.includes(status);
    const holdChanging =
      assignment.tableId !== existing.tableId ||
      assignment.combinationId !== existing.combinationId ||
      dateTime.getTime() !== existing.dateTime.getTime() ||
      partySize !== existing.partySize ||
      durationMinutes !== existing.durationMinutes ||
      reinstating;
    if (holdChanging && OCCUPYING.includes(status)) {
      const conflict = await findConflict(tx, {
        tableIds: assignment.tableIds,
        start: dateTime,
        durationMinutes: reservationDuration(rules, { partySize, shiftId, durationMinutes }),
        excludeReservationId: existing.id,
      });
      if (conflict) {
        return { error: conflictMessage(conflict, req.restaurant.timezone), status: 409 };
      }
    }

    const plan = planStatusTransition(existing.status, status, existing);

    const { combinationId: _c, tableId: _t, confirmed: _ok, ...plainFields } = body;
    const now = new Date();
    const reservation = await tx.reservation.update({
      where: { id: existing.id },
      data: {
        ...plainFields,
        tableId: assignment.tableId,
        combinationId: assignment.combinationId,
        shiftId,
        ...plan.timestamps,
      },
      include,
    });

    // Guest counters follow the status: +1 entering Completed/No-show/Cancelled, -1 leaving it.
    // The decrement is guarded so a counter that was already out of sync can't go negative.
    for (const { field, delta } of plan.counterDeltas) {
      if (delta > 0) {
        await tx.guest.update({ where: { id: reservation.guestId }, data: { [field]: { increment: 1 } } });
      } else {
        await tx.guest.updateMany({ where: { id: reservation.guestId, [field]: { gt: 0 } }, data: { [field]: { decrement: 1 } } });
      }
    }

    // Keep the floor plan in sync with the reservation book: seating occupies the party's
    // table(s); a seated party leaving buses them; undoing a seating frees them. Bus/release only
    // touch tables still occupied, so a table a host already re-statused isn't overwritten.
    const ids = occupiedTableIds(reservation);
    let updatedTables: Awaited<ReturnType<typeof tx.restaurantTable.findMany>> = [];
    if (plan.tableAction && ids.length > 0) {
      const occupied = { in: ["SEATED", "ORDERED"] as ("SEATED" | "ORDERED")[] };
      const where =
        plan.tableAction === "seat" ? { id: { in: ids } } : { id: { in: ids }, status: occupied };
      const touched = await tx.restaurantTable.findMany({ where, select: { id: true } });
      const newStatus = plan.tableAction === "seat" ? "SEATED" : plan.tableAction === "bus" ? "NEEDS_CLEANING" : "OPEN";
      await tx.restaurantTable.updateMany({
        where: { id: { in: touched.map((t) => t.id) } },
        data: { status: newStatus, statusUpdatedAt: now },
      });
      updatedTables = await tx.restaurantTable.findMany({ where: { id: { in: touched.map((t) => t.id) } } });
    }

    return { reservation, updatedTables, plan, rules };
  });
  if ("error" in result) {
    const { status, ...problem } = result;
    return res.status(status!).json(problem);
  }
  const { reservation, updatedTables, plan, rules } = result;

  let cap: { overCap: boolean; capDetail: string | null } = { overCap: false, capDetail: null };
  if (
    body.partySize !== undefined ||
    body.dateTime !== undefined ||
    body.status !== undefined ||
    body.excludeFromPacing !== undefined
  ) {
    cap = await checkPacingCap(req.db, req.restaurant.timezone, {
      dateTime: reservation.dateTime,
      partySize: reservation.partySize,
      shiftId: reservation.shiftId,
      excludeId: reservation.id,
      excludeFromPacing: reservation.excludeFromPacing,
    });
    if (cap.overCap) {
      console.warn(`[pacing] reservation ${reservation.id} update exceeds cap: ${cap.capDetail}`);
    }
  }

  if (plan.counterDeltas.some((d) => d.field === "visitCount" || d.field === "noShowCount")) {
    await recomputeAutoTags(req.db, reservation.guestId);
  }
  for (const table of updatedTables) emitTo(req.restaurant.id, "table:updated", table);

  res.json({ ...withDuration(reservation, rules), overCap: cap.overCap, capDetail: cap.capDetail });
});

export default router;
