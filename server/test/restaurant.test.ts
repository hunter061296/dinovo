import request from "supertest";
import { describe, expect, it } from "vitest";
import { fillLegacyTimezone } from "../src/lib/legacyTimezone";
import { prisma } from "../src/lib/prisma";
import { DAY, RESTAURANT_ID, app, as, at, makeDinnerShift, makeGuest, makeRestaurant } from "./helpers";

const login = (email: string, password: string) => request(app).post("/api/auth/login").send({ email, password });

describe("restaurant settings", () => {
  it("can be read by everyone and changed by managers", async () => {
    const [host, manager] = [await as("HOST"), await as("MANAGER")];
    expect((await host.get("/api/restaurant")).body.name).toBe("Test Bistro");
    expect((await host.patch("/api/restaurant", { name: "Nope" })).status).toBe(403);
    const res = await manager.patch("/api/restaurant", { name: " Chez Test ", phone: "", website: "https://chez.test" });
    expect(res.body).toMatchObject({ name: "Chez Test", phone: null, website: "https://chez.test" });
  });

  it("refuses bad values", async () => {
    const manager = await as("MANAGER");
    for (const body of [{ name: " " }, { timezone: "Mars/Base" }, { timezone: "" }, { website: "javascript:alert(1)" }, { maxAdvanceDays: 0 }]) {
      expect((await manager.patch("/api/restaurant", body)).status).toBe(400);
    }
  });

  it("decides which day a booking falls on", async () => {
    const [manager, guest] = [await as("MANAGER"), await makeGuest()];
    // 9pm in New York is already the next morning in London.
    await manager.post("/api/reservations", { guestId: guest.id, partySize: 2, dateTime: at(21) });
    const count = async () => (await manager.get(`/api/reservations?date=${DAY}`)).body.length;
    expect(await count()).toBe(1);
    await manager.patch("/api/restaurant", { timezone: "Europe/London" });
    expect(await count()).toBe(0);
  });

  it("fills in the timezone the migration left empty, and only that one", async () => {
    await prisma.restaurant.update({ where: { id: RESTAURANT_ID }, data: { timezone: "" } });
    process.env.RESTAURANT_TIMEZONE = "America/Chicago";
    const other = await makeRestaurant();
    await fillLegacyTimezone();
    delete process.env.RESTAURANT_TIMEZONE;
    expect((await prisma.restaurant.findUniqueOrThrow({ where: { id: RESTAURANT_ID } })).timezone).toBe("America/Chicago");
    expect((await prisma.restaurant.findUniqueOrThrow({ where: { id: other.id } })).timezone).toBe("America/New_York");
  });
});

describe("booking limits", () => {
  const setup = async () => {
    const [manager, guest] = [await as("MANAGER"), await makeGuest()];
    await makeDinnerShift();
    const book = (dateTime: Date, extra = {}) => manager.post("/api/reservations", { guestId: guest.id, partySize: 2, dateTime, ...extra });
    return { manager, book };
  };

  it("refuses a day that has passed, even when confirmed, but allows earlier today", async () => {
    const { book } = await setup();
    expect((await book(at(19, 0, "2026-10-02"), { confirmed: true })).status).toBe(400);
    expect((await book(at(7, 0, "2026-10-03"), { confirmed: true })).status).toBe(201);
  });

  it("asks before booking outside opening hours", async () => {
    const { book } = await setup();
    const res = await book(at(3));
    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({ code: "CONFIRM_BOOKING_TIME", error: expect.stringMatching(/opening hours/) });
    expect(await prisma.reservation.count()).toBe(0);
    expect((await book(at(3), { confirmed: true })).status).toBe(201);
    expect((await book(at(19))).status).toBe(201);
  });

  it("asks before booking a closed day", async () => {
    const { manager, book } = await setup();
    const closure = await manager.post("/api/restaurant/closures", { date: DAY, reason: "Wedding" });
    expect(closure.status).toBe(201);
    expect((await manager.post("/api/restaurant/closures", { date: DAY })).status).toBe(409);
    expect((await book(at(19))).body.error).toMatch(/closed that day \(Wedding\)/);
    await manager.del(`/api/restaurant/closures/${closure.body.id}`);
    expect((await book(at(19))).status).toBe(201);
  });

  it("asks before booking further ahead than the setting", async () => {
    const { manager, book } = await setup();
    await manager.patch("/api/restaurant", { maxAdvanceDays: 7 });
    expect((await book(at(19))).status).toBe(201);
    expect((await book(at(19, 0, "2026-10-17"))).body.error).toMatch(/more than 7 days/);
  });

  it("checks a move to a new time, but not an edit that keeps it", async () => {
    const { manager, book } = await setup();
    const { id } = (await book(at(3), { confirmed: true })).body;
    expect((await manager.patch(`/api/reservations/${id}`, { dateTime: at(3), generalNote: "Early" })).status).toBe(200);
    expect((await manager.patch(`/api/reservations/${id}`, { dateTime: at(4) })).body.code).toBe("CONFIRM_BOOKING_TIME");
    expect((await manager.patch(`/api/reservations/${id}`, { dateTime: at(4), confirmed: true })).status).toBe(200);
  });

  it("rejects closing a date that doesn't exist or has passed", async () => {
    const { manager } = await setup();
    for (const date of ["2027-02-31", "2027-13-01", "2026-10-02", "soon"]) {
      expect((await manager.post("/api/restaurant/closures", { date })).status).toBe(400);
    }
  });
});

describe("adding restaurants", () => {
  const body = { name: "New Place", timezone: "America/Denver", admin: { name: "Nia", email: "nia@new.test", password: "a-much-better-one" } };

  it("is only for the Dinovo owner", async () => {
    const admin = await as("ADMIN");
    expect((await admin.get("/api/platform/restaurants")).status).toBe(403);
    expect((await admin.post("/api/platform/restaurants", body)).status).toBe(403);
  });

  it("creates an empty restaurant whose admin can sign in and see only it", async () => {
    const owner = await as("ADMIN", { isPlatformAdmin: true });
    await makeGuest();
    const res = await owner.post("/api/platform/restaurants", body);
    expect(res.status).toBe(201);
    expect(JSON.stringify(res.body)).not.toMatch(/password|email/i);
    expect((await owner.post("/api/platform/restaurants", body)).status).toBe(409);

    const session = await login(body.admin.email, body.admin.password);
    expect(session.body.user).toMatchObject({ role: "ADMIN", isPlatformAdmin: false });
    const auth = { Authorization: `Bearer ${session.body.token}` };
    expect((await request(app).get("/api/guests").set(auth)).body).toEqual([]);
    expect((await request(app).get("/api/restaurant").set(auth)).body.name).toBe("New Place");
  });

  it("can't be reached by a fellow admin granting it or resetting the owner's password", async () => {
    const [owner, admin] = [await as("ADMIN", { isPlatformAdmin: true }), await as("ADMIN")];
    expect((await admin.patch(`/api/users/${owner.user.id}`, { password: "a-much-better-one" })).status).toBe(403);
    await admin.patch(`/api/users/${admin.user.id}`, { name: "Me", isPlatformAdmin: true });
    expect((await admin.get("/api/platform/restaurants")).status).toBe(403);
  });
});

describe("sign-in limit", () => {
  it("locks the account being guessed and nobody else's", async () => {
    const [target, other] = [await as("HOST"), await as("HOST")];
    for (let i = 0; i < 10; i++) expect((await login(target.user.email, "wrong")).status).toBe(401);
    expect((await login(target.user.email.toUpperCase(), "wrong")).status).toBe(429);
    expect((await login(other.user.email, "password123")).status).toBe(200);
  });

  it("doesn't count successful sign-ins", async () => {
    const { user } = await as("HOST");
    for (let i = 0; i < 12; i++) expect((await login(user.email, "password123")).status).toBe(200);
  });
});
