import { readFileSync, readdirSync } from "fs";
import path from "path";
import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "../src/lib/prisma";
import { restaurantDb, scopeArgs } from "../src/lib/tenant";
import { DAY, RESTAURANT_ID, as, at, makeDinnerShift, makeGuest, makeRestaurant, makeTable, mins } from "./helpers";
import { emitted } from "./setup";

// "Ours" is the restaurant under attack; "theirs" is an admin of a different one, who has got hold of
// every one of our ids.
async function setup() {
  const theirs = await makeRestaurant("Other Place");
  const [us, them] = [await as("ADMIN"), await as("ADMIN", { restaurantId: theirs.id })];
  const [table, table2, guest, shift] = [await makeTable(), await makeTable(), await makeGuest("Secret"), await makeDinnerShift()];
  const base = { restaurantId: RESTAURANT_ID };
  const section = await prisma.section.create({ data: { ...base, name: "Patio" } });
  const combination = await prisma.tableCombination.create({
    data: { ...base, capacity: 8, tables: { connect: [{ id: table.id }, { id: table2.id }] } },
  });
  const block = await prisma.tableBlock.create({ data: { ...base, tableId: table2.id, startsAt: at(12), endsAt: at(13) } });
  const reservation = await prisma.reservation.create({
    data: { ...base, guestId: guest.id, partySize: 2, dateTime: at(19), tableId: table.id, shiftId: shift.id },
  });
  const waiting = await prisma.waitlistEntry.create({ data: { ...base, guestName: "Secret", partySize: 2, quotedWaitMinutes: 5 } });
  const closure = await prisma.closure.create({ data: { ...base, date: "2026-12-25" } });
  await prisma.turnTime.create({ data: { ...base, shiftId: null, maxPartySize: 2, minutes: 75 } });
  await prisma.pacingRule.create({ data: { ...base, shiftId: shift.id, timeSlotMinutes: mins(19), maxCovers: 4, maxPartySize: 6 } });
  return { theirs, us, them, table, table2, guest, shift, section, combination, block, reservation, waiting, closure };
}
let s: Awaited<ReturnType<typeof setup>>;
beforeEach(async () => {
  s = await setup();
});

const snapshot = async () =>
  JSON.stringify(
    await Promise.all([
      prisma.restaurant.findMany(), prisma.user.findMany({ orderBy: { id: "asc" } }), prisma.section.findMany(),
      prisma.restaurantTable.findMany({ orderBy: { id: "asc" } }), prisma.guest.findMany(), prisma.shift.findMany(),
      prisma.pacingRule.findMany(), prisma.turnTime.findMany(), prisma.tableCombination.findMany({ include: { tables: true } }),
      prisma.tableBlock.findMany(), prisma.reservation.findMany(), prisma.waitlistEntry.findMany(), prisma.closure.findMany(),
    ]),
  );

describe("another restaurant's staff", () => {
  it("see none of our records in any list", async () => {
    const lists = [
      "/api/tables", "/api/tables/seated-summary", "/api/sections", "/api/guests", "/api/guests?search=Secret", "/api/shifts",
      "/api/waitlist", "/api/table-combinations", `/api/reservations?date=${DAY}`, `/api/table-blocks?date=${DAY}`, "/api/restaurant/closures",
    ];
    for (const url of lists) {
      const res = await s.them.get(url);
      expect([url, res.status, res.body]).toEqual([url, 200, []]);
    }
    expect((await s.them.get("/api/turn-times")).body.rules).toEqual([]);
    expect((await s.them.get("/api/users")).body.map((u: { id: string }) => u.id)).toEqual([s.them.user.id]);
    expect((await s.them.get("/api/restaurant")).body.id).toBe(s.theirs.id);
    expect((await s.them.get("/api/reports/summary?range=week")).body.totalReservations).toBe(0);
  });

  it("can't open, change or delete our records, even knowing their ids", async () => {
    const before = await snapshot();
    const missing = [
      await s.them.get(`/api/guests/${s.guest.id}`),
      await s.them.patch(`/api/guests/${s.guest.id}`, { notes: "x" }),
      await s.them.del(`/api/guests/${s.guest.id}`),
      await s.them.post(`/api/guests/${s.guest.id}/notify`),
      await s.them.patch(`/api/reservations/${s.reservation.id}`, { status: "CANCELLED" }),
      await s.them.patch(`/api/tables/${s.table.id}`, { capacity: 9 }),
      await s.them.patch(`/api/tables/${s.table.id}/status`, { status: "SEATED" }),
      await s.them.post(`/api/tables/${s.table.id}/notify`),
      await s.them.del(`/api/tables/${s.table.id}`),
      await s.them.patch(`/api/sections/${s.section.id}`, { name: "x" }),
      await s.them.del(`/api/sections/${s.section.id}`),
      await s.them.patch(`/api/shifts/${s.shift.id}`, { name: "x" }),
      await s.them.del(`/api/shifts/${s.shift.id}`),
      await s.them.put(`/api/shifts/${s.shift.id}/pacing-rules/${mins(19)}`, { maxCovers: 1, maxPartySize: 1 }),
      await s.them.del(`/api/shifts/${s.shift.id}/pacing-rules/${mins(19)}`),
      await s.them.put("/api/turn-times", { shiftId: s.shift.id, rules: [] }),
      await s.them.patch(`/api/table-combinations/${s.combination.id}`, { capacity: 3 }),
      await s.them.del(`/api/table-combinations/${s.combination.id}`),
      await s.them.patch(`/api/table-blocks/${s.block.id}`, { reason: "x" }),
      await s.them.del(`/api/table-blocks/${s.block.id}`),
      await s.them.patch(`/api/waitlist/${s.waiting.id}`, { status: "CANCELLED" }),
      await s.them.post(`/api/waitlist/${s.waiting.id}/seat`, { tableId: s.table.id }),
      await s.them.patch(`/api/users/${s.us.user.id}`, { password: "a-much-better-one" }),
      await s.them.del(`/api/restaurant/closures/${s.closure.id}`),
      await s.them.get(`/api/reports/shift-overview?shiftId=${s.shift.id}&date=${DAY}`),
    ];
    expect(missing.map((r) => r.status)).toEqual(missing.map(() => 404));
    expect(await snapshot()).toBe(before);
  });

  it("can't attach our records to theirs", async () => {
    const [guest, table] = [await makeGuest("Mine", s.theirs.id), await makeTable(4, "SQUARE", s.theirs.id)];
    const before = await snapshot();
    const booking = { guestId: guest.id, partySize: 2, dateTime: at(19) };
    const refused = [
      await s.them.post("/api/reservations", { ...booking, guestId: s.guest.id }),
      await s.them.post("/api/reservations", { ...booking, tableId: s.table.id }),
      await s.them.post("/api/reservations", { ...booking, combinationId: s.combination.id }),
      await s.them.post("/api/table-blocks", { tableId: s.table.id, startsAt: at(12), endsAt: at(13) }),
      await s.them.post("/api/table-combinations", { tableIds: [table.id, s.table.id] }),
      await s.them.post("/api/tables", { number: 50, capacity: 2, shape: "ROUND", sectionId: s.section.id }),
      await s.them.patch(`/api/tables/${table.id}`, { sectionId: s.section.id }),
      await s.them.post(`/api/guests/${guest.id}/merge`, { duplicateId: s.guest.id }),
    ];
    for (const r of refused) expect([400, 404]).toContain(r.status);
    expect(await snapshot()).toBe(before);
  });

  it("can use the same table numbers and section names", async () => {
    expect((await s.them.post("/api/tables", { number: s.table.number, capacity: 2, shape: "ROUND" })).status).toBe(201);
    expect((await s.them.post("/api/sections", { name: "Patio" })).status).toBe(201);
  });

  it("never receive our live updates", async () => {
    await s.us.patch(`/api/tables/${s.table.id}/status`, { status: "SEATED" });
    await s.us.post("/api/waitlist", { guestName: "Ann", partySize: 2 });
    expect(emitted.length).toBe(2);
    expect(new Set(emitted.map((e) => e.room))).toEqual(new Set([`restaurant:${RESTAURANT_ID}`]));
  });
});

describe("the scoped database client", () => {
  it("overrides a restaurant id supplied by the caller", async () => {
    const db = restaurantDb(s.theirs.id);
    expect(await db.guest.findMany({ where: { restaurantId: RESTAURANT_ID } })).toEqual([]);
    const made = await db.guest.create({ data: { restaurantId: RESTAURANT_ID, firstName: "A", lastName: "B" } });
    expect(made.restaurantId).toBe(s.theirs.id);
    expect((await db.guest.update({ where: { id: made.id }, data: { restaurantId: RESTAURANT_ID } })).restaurantId).toBe(s.theirs.id);
  });

  it("stays scoped inside a transaction", async () => {
    expect(await restaurantDb(s.theirs.id).$transaction((tx) => tx.reservation.count())).toBe(0);
  });

  it("refuses an operation it doesn't know how to scope", () => {
    expect(() => scopeArgs("Guest", "somethingNew", {}, "r")).toThrow(/isn't scoped/);
    expect(() => scopeArgs("Restaurant", "delete", {}, "r")).toThrow();
  });

  // The plain client is for sign-in and for running Dinovo itself. Adding a route here means
  // checking by hand that it can't leak one restaurant's data to another.
  it("is the only client routes use, apart from the known exceptions", () => {
    const dir = path.join(__dirname, "../src/routes");
    const plain = readdirSync(dir).filter((f) => readFileSync(path.join(dir, f), "utf8").includes('from "../lib/prisma"'));
    expect(plain.sort()).toEqual(["auth.ts", "platform.ts", "public.ts", "users.ts"]);
  });
});
