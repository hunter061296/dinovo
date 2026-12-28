import type { ScopedDb } from "./tenant";
import type { Restaurant } from "@prisma/client";
import { MAX_DURATION_MINUTES, intervalsOverlap, occupiedTableIds } from "./tableAvailability";
import { SLOT_MINUTES, slotMinutesFor } from "./pacing";
import { addDaysToISODate, dayOfWeekForISODate, todayISODate, zonedDateTime, zonedDayBounds } from "./time";
import { loadTurnTimes, reservationDuration, resolveTurnMinutes } from "./turnTimes";

// Which times a guest can book for themselves. Staff get warnings they can override; a guest is only
// ever offered a time that breaks none of the restaurant's rules and has a table to go with it.

const MINUTE_MS = 60_000;

export interface OpenSlot {
  minutes: number; // from midnight, restaurant time
  dateTime: Date;
  shiftId: string;
  // The table (or combination) the booking will be given. A combination is stored with its
  // lowest-numbered table, as everywhere else.
  tableId: string;
  combinationId: string | null;
}

type Seating = { tableId: string; combinationId: string | null; tableIds: string[]; capacity: number };

// Smallest seating that fits and is entirely free. Single tables win over combinations, so tables
// aren't tied together while one would do.
function pickSeating(seatings: Seating[], partySize: number, taken: Set<string>): Seating | undefined {
  return seatings.find((s) => s.capacity >= partySize && s.tableIds.every((id) => !taken.has(id)));
}

export async function findOpenSlots(
  db: ScopedDb,
  restaurant: Restaurant,
  date: string,
  partySize: number,
  now: Date = new Date(),
): Promise<OpenSlot[]> {
  const tz = restaurant.timezone;
  const today = todayISODate(tz);
  if (partySize > restaurant.onlineMaxPartySize) return [];
  if (date < today || date > addDaysToISODate(today, restaurant.maxAdvanceDays)) return [];
  if (await db.closure.findFirst({ where: { date } })) return [];

  const { start: dayStart, end: dayEnd } = zonedDayBounds(date, tz);
  const reach = MAX_DURATION_MINUTES * MINUTE_MS;
  const window = { gt: new Date(dayStart.getTime() - reach), lt: new Date(dayEnd.getTime() + reach) };
  const [shifts, rules, tables, combinations, reservations, blocks] = await Promise.all([
    db.shift.findMany({ where: { dayOfWeek: dayOfWeekForISODate(date) }, include: { pacingRules: true }, orderBy: { startMinutes: "asc" } }),
    loadTurnTimes(db),
    db.restaurantTable.findMany({ orderBy: [{ capacity: "asc" }, { number: "asc" }] }),
    db.tableCombination.findMany({ include: { tables: { orderBy: { number: "asc" } } }, orderBy: { capacity: "asc" } }),
    db.reservation.findMany({
      where: { dateTime: window, status: { in: ["BOOKED", "SEATED", "COMPLETED"] } },
      include: { combination: { include: { tables: { select: { id: true } } } } },
    }),
    db.tableBlock.findMany({ where: { startsAt: { lt: window.lt }, endsAt: { gt: window.gt } } }),
  ]);

  const seatings: Seating[] = [
    ...tables.map((t) => ({ tableId: t.id, combinationId: null, tableIds: [t.id], capacity: t.capacity })),
    ...combinations
      .filter((c) => c.tables.length > 0)
      .map((c) => ({ tableId: c.tables[0].id, combinationId: c.id, tableIds: c.tables.map((t) => t.id), capacity: c.capacity })),
  ];

  // Everything that keeps a table busy, or will need one.
  const holds: { start: number; end: number; tableIds: string[]; partySize: number }[] = [
    ...reservations
      .filter((r) => r.status !== "COMPLETED")
      .map((r) => {
        const start = r.dateTime.getTime();
        return { start, end: start + reservationDuration(rules, r) * MINUTE_MS, tableIds: occupiedTableIds(r), partySize: r.partySize };
      }),
    ...blocks.map((b) => ({ start: b.startsAt.getTime(), end: b.endsAt.getTime(), tableIds: [b.tableId], partySize: 0 })),
    // Walk-ins aren't reservations; the floor plan is the only sign of them. Their party size isn't
    // recorded, so the table's own size stands in, as in lib/waitEstimate.ts.
    ...tables
      .filter((t) => t.status === "SEATED" || t.status === "ORDERED")
      .map((t) => {
        const start = t.statusUpdatedAt.getTime();
        return { start, end: start + resolveTurnMinutes(rules, t.capacity, null) * MINUTE_MS, tableIds: [t.id], partySize: 0 };
      }),
  ];

  const coversBySlot = new Map<number, number>();
  for (const r of reservations) {
    if (r.excludeFromPacing || r.dateTime < dayStart || r.dateTime >= dayEnd) continue;
    const slot = slotMinutesFor(r.dateTime, tz);
    coversBySlot.set(slot, (coversBySlot.get(slot) ?? 0) + r.partySize);
  }

  const earliest = now.getTime() + restaurant.onlineMinNoticeMinutes * MINUTE_MS;
  const slots = new Map<number, OpenSlot>();
  for (const shift of shifts) {
    for (let minutes = Math.ceil(shift.startMinutes / SLOT_MINUTES) * SLOT_MINUTES; minutes < shift.endMinutes; minutes += SLOT_MINUTES) {
      if (slots.has(minutes)) continue;
      const dateTime = zonedDateTime(date, minutes, tz);
      const start = dateTime.getTime();
      if (start < earliest) continue;

      const rule = shift.pacingRules.find((r) => r.timeSlotMinutes === minutes);
      if (rule && (partySize > rule.maxPartySize || (coversBySlot.get(minutes) ?? 0) + partySize > rule.maxCovers)) continue;

      const end = start + resolveTurnMinutes(rules, partySize, shift.id) * MINUTE_MS;
      const overlapping = holds.filter((h) => intervalsOverlap(start, end, h.start, h.end));
      const taken = new Set(overlapping.flatMap((h) => h.tableIds));
      // Bookings not yet given a table still need one, so set the likeliest ones aside, biggest
      // parties first. Otherwise the book fills up with parties nobody can seat.
      const unassigned = overlapping.filter((h) => h.tableIds.length === 0).sort((a, b) => b.partySize - a.partySize);
      for (const h of unassigned) pickSeating(seatings, h.partySize, taken)?.tableIds.forEach((id) => taken.add(id));

      const seating = pickSeating(seatings, partySize, taken);
      if (!seating) continue;
      slots.set(minutes, { minutes, dateTime, shiftId: shift.id, tableId: seating.tableId, combinationId: seating.combinationId });
    }
  }
  return [...slots.values()].sort((a, b) => a.minutes - b.minutes);
}
