import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "../src/lib/prisma";
import { DAY, RESTAURANT_ID, app, as, at, makeDinnerShift, makeGuest, makeRestaurant, makeTable, mins } from "./helpers";
import { emitted } from "./setup";

const base = { restaurantId: RESTAURANT_ID };
const guest = { firstName: "Ann", lastName: "Lee", phone: "(555) 010-0000", email: "ann@x.test" };
const slotsFor = async (partySize = 2, date = DAY) =>
  (await request(app).get(`/api/public/restaurants/bistro/slots?date=${date}&partySize=${partySize}`)).body.map((s: { minutes: number }) => s.minutes) as number[];
const book = (extra = {}) =>
  request(app).post("/api/public/restaurants/bistro/bookings").send({ ...guest, date: DAY, minutes: mins(19), partySize: 2, ...extra });

let shift: Awaited<ReturnType<typeof makeDinnerShift>>;
beforeEach(async () => {
  await prisma.restaurant.update({ where: { id: RESTAURANT_ID }, data: { slug: "bistro", onlineBooking: true } });
  shift = await makeDinnerShift(); // Saturdays 5-11pm, parties hold a table for 90 minutes
});

describe("times offered to guests", () => {
  it("are every half hour of the shift when a table is free", async () => {
    await makeTable(4);
    const slots = await slotsFor();
    expect(slots[0]).toBe(mins(17));
    expect(slots.at(-1)).toBe(mins(22, 30));
    expect(slots.length).toBe(12);
  });

  it("leave out times when every table that fits is taken", async () => {
    const [small, big] = [await makeTable(2), await makeTable(6)];
    const g = await makeGuest();
    await prisma.reservation.create({ data: { ...base, guestId: g.id, partySize: 4, dateTime: at(19), tableId: big.id } });
    expect(await slotsFor(2)).toContain(mins(19)); // the small table is still free
    const large = await slotsFor(4);
    expect(large).not.toContain(mins(18)); // would still be seated at 7
    expect(large).not.toContain(mins(20));
    expect(large).toEqual(expect.arrayContaining([mins(17, 30), mins(20, 30)]));
    await prisma.tableBlock.create({ data: { ...base, tableId: small.id, startsAt: at(17), endsAt: at(23) } });
    expect(await slotsFor(2)).not.toContain(mins(19));
  });

  it("keep a table back for a booking that hasn't been given one", async () => {
    await makeTable(4);
    const g = await makeGuest();
    await prisma.reservation.create({ data: { ...base, guestId: g.id, partySize: 2, dateTime: at(19) } });
    expect(await slotsFor()).not.toContain(mins(19));
  });

  it("use a combination for a party no single table fits", async () => {
    const [a, b] = [await makeTable(4), await makeTable(4)];
    expect(await slotsFor(7)).toEqual([]);
    const combo = await prisma.tableCombination.create({ data: { ...base, capacity: 8, tables: { connect: [{ id: a.id }, { id: b.id }] } } });
    expect(await slotsFor(7)).toContain(mins(19));
    expect((await book({ partySize: 7 })).status).toBe(201);
    expect(await prisma.reservation.findFirst()).toMatchObject({ tableId: a.id, combinationId: combo.id });
    expect(await slotsFor(2)).not.toContain(mins(19));
  });

  it("respect the slot's guest limits", async () => {
    for (let i = 0; i < 4; i++) await makeTable(6);
    await prisma.pacingRule.create({ data: { ...base, shiftId: shift.id, timeSlotMinutes: mins(19), maxCovers: 6, maxPartySize: 4 } });
    expect(await slotsFor(5)).not.toContain(mins(19));
    expect((await book({ partySize: 4 })).status).toBe(201);
    expect(await slotsFor(3)).not.toContain(mins(19));
    expect(await slotsFor(2)).toContain(mins(19));
  });

  it("respect closed days, days ahead, days with no shift and the largest party", async () => {
    await makeTable(10);
    expect(await slotsFor(9)).toEqual([]);
    expect(await slotsFor(2, "2026-10-11")).toEqual([]); // Sunday
    expect(await slotsFor(2, "2026-09-26")).toEqual([]); // past
    await prisma.restaurant.update({ where: { id: RESTAURANT_ID }, data: { maxAdvanceDays: 5 } });
    expect(await slotsFor()).toEqual([]);
    await prisma.restaurant.update({ where: { id: RESTAURANT_ID }, data: { maxAdvanceDays: 90 } });
    await prisma.closure.create({ data: { ...base, date: DAY } });
    expect(await slotsFor()).toEqual([]);
  });

  it("respect minimum notice, and walk-ins already seated", async () => {
    // The clock is pinned to Saturday, October 3, 8 AM (test/setup.ts).
    const today = "2026-10-03";
    const table = await makeTable(4);
    await prisma.restaurant.update({ where: { id: RESTAURANT_ID }, data: { onlineMinNoticeMinutes: 10 * 60 } });
    expect((await slotsFor(2, today))[0]).toBe(mins(18));
    await prisma.restaurantTable.update({ where: { id: table.id }, data: { status: "SEATED", statusUpdatedAt: at(17, 30, today) } });
    expect((await slotsFor(2, today))[0]).toBe(mins(19));
  });
});

describe("booking online", () => {
  it("creates a reservation with a table, and tells this restaurant's screens", async () => {
    const table = await makeTable(2);
    const res = await book({ note: "Window please" });
    expect(res.status).toBe(201);
    expect(Object.keys(res.body)).toEqual(["manageToken"]);
    const r = await prisma.reservation.findFirstOrThrow({ include: { guest: true } });
    expect(r).toMatchObject({ source: "ONLINE", tableId: table.id, shiftId: shift.id, generalNote: "Window please", guest });
    expect(r.dateTime).toEqual(at(19));
    expect(emitted).toEqual([
      { room: `restaurant:${RESTAURANT_ID}`, event: "reservation:booked-online", payload: { id: r.id, guestName: "Ann Lee", partySize: 2, date: DAY, time: "7:00 PM" } },
    ]);
  });

  it("gives the last table to only one of two guests", async () => {
    for (let i = 0; i < 5; i++) {
      await prisma.reservation.deleteMany();
      await prisma.restaurantTable.deleteMany();
      await makeTable(2);
      const results = await Promise.all([book(), book({ lastName: "Other", email: "o@x.test", phone: "5550199999" })]);
      expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    }
  });

  it("refuses a time that was never on offer", async () => {
    await makeTable(4);
    for (const minutes of [mins(3), mins(19, 10)]) expect((await book({ minutes })).status).toBe(409);
    expect((await book({ partySize: 20 })).status).toBe(409);
    expect(await prisma.guest.count()).toBe(0);
  });

  it("checks the guest's details", async () => {
    await makeTable(4);
    for (const bad of [{ firstName: " " }, { phone: "12" }, { email: "nope" }, { date: "2027-02-31" }, { note: "x".repeat(501) }]) {
      expect((await book(bad)).status).toBe(400);
    }
  });

  it("reuses a matching profile without changing it", async () => {
    await makeTable(4);
    const known = await prisma.guest.create({ data: { ...base, firstName: "Annabel", lastName: "Lee", phone: "555-010-0000", tags: ["VIP"] } });
    await book();
    expect(await prisma.guest.findMany()).toEqual([expect.objectContaining({ id: known.id, firstName: "Annabel", email: null, tags: ["VIP"] })]);
  });

  it("stops one person filling the book", async () => {
    for (let i = 0; i < 6; i++) await makeTable(4);
    expect((await book()).status).toBe(201);
    expect((await book()).body.error).toMatch(/already have a booking at that time/);
    expect((await book({ minutes: mins(20) })).status).toBe(201);
    expect((await book({ minutes: mins(21) })).status).toBe(201);
    expect((await book({ minutes: mins(22) })).body.error).toMatch(/call the restaurant/);
  });
});

describe("the booking page", () => {
  it("is off until turned on, and shows nothing private", async () => {
    const page = () => request(app).get("/api/public/restaurants/bistro");
    expect((await page()).body).toEqual({
      name: "Test Bistro", phone: null, address: null, website: null, maxPartySize: 8, firstDate: "2026-10-03", lastDate: "2027-01-01",
    });
    await makeTable(4);
    await prisma.restaurant.update({ where: { id: RESTAURANT_ID }, data: { onlineBooking: false } });
    expect((await page()).status).toBe(404);
    expect((await book()).status).toBe(404);
  });

  it("needs an address nobody else has", async () => {
    const manager = await as("MANAGER");
    const other = await makeRestaurant("Other");
    await prisma.restaurant.update({ where: { id: other.id }, data: { slug: "taken" } });
    expect((await manager.patch("/api/restaurant", { slug: "taken" })).body.error).toMatch(/already uses/);
    expect((await manager.patch("/api/restaurant", { slug: "no spaces!" })).status).toBe(400);
    const theirs = await as("ADMIN", { restaurantId: (await makeRestaurant("Third")).id });
    expect((await theirs.patch("/api/restaurant", { onlineBooking: true })).status).toBe(400);
    expect((await theirs.patch("/api/restaurant", { onlineBooking: true, slug: "Third-Place" })).body.slug).toBe("third-place");
  });
});

describe("cancelling online", () => {
  it("frees the table, counts it, and only works once", async () => {
    await makeTable(2);
    const { manageToken } = (await book()).body;
    const url = `/api/public/bookings/${manageToken}`;
    expect((await request(app).get(url)).body).toMatchObject({ date: DAY, time: "7:00 PM", partySize: 2, status: "BOOKED", canCancel: true });
    expect(await slotsFor()).not.toContain(mins(19));
    expect((await request(app).post(`${url}/cancel`)).status).toBe(200);
    expect((await request(app).post(`${url}/cancel`)).status).toBe(409);
    expect((await request(app).get(url)).body).toMatchObject({ status: "CANCELLED", canCancel: false });
    expect((await prisma.guest.findFirstOrThrow()).cancellationCount).toBe(1);
    expect(await slotsFor()).toContain(mins(19));
    expect(emitted.map((e) => e.event)).toEqual(["reservation:booked-online", "reservation:cancelled-online"]);
  });

  it("isn't possible once seated, or with a made-up link", async () => {
    await makeTable(2);
    const { manageToken } = (await book()).body;
    await prisma.reservation.updateMany({ data: { status: "SEATED" } });
    expect((await request(app).post(`/api/public/bookings/${manageToken}/cancel`)).status).toBe(409);
    expect((await request(app).post("/api/public/bookings/guess/cancel")).status).toBe(404);
  });
});
