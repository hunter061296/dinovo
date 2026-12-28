import { describe, expect, it } from "vitest";
import { prisma } from "../src/lib/prisma";
import { RESTAURANT_ID, as, at, makeGuest } from "./helpers";

const visit = (guestId: string, extra = {}) =>
  prisma.reservation.create({
    data: { restaurantId: RESTAURANT_ID, guestId, partySize: 2, dateTime: at(19, 0, "2026-09-26"), status: "COMPLETED", ...extra },
  });

describe("editing a guest", () => {
  it("changes their name and contact details, for any role", async () => {
    const [host, guest] = [await as("HOST"), await makeGuest()];
    const res = await host.patch(`/api/guests/${guest.id}`, { firstName: "Zoë", phone: " 555-0100 ", email: "zoe@x.test" });
    expect(res.body).toMatchObject({ firstName: "Zoë", lastName: "Guest", phone: "555-0100", email: "zoe@x.test" });
    expect((await host.patch(`/api/guests/${guest.id}`, { email: "" })).body.email).toBeNull();
  });

  it("refuses an empty name or a bad email", async () => {
    const [host, guest] = [await as("HOST"), await makeGuest()];
    expect((await host.patch(`/api/guests/${guest.id}`, { firstName: " " })).status).toBe(400);
    expect((await host.patch(`/api/guests/${guest.id}`, { email: "nope" })).status).toBe(400);
  });
});

describe("merging a duplicate", () => {
  it("moves visits, counts, tags and notes, and keeps this profile's own details", async () => {
    const manager = await as("MANAGER");
    const [keep, dupe] = [await makeGuest("Keep"), await makeGuest("Dupe")];
    await prisma.guest.update({ where: { id: keep.id }, data: { phone: "1", visitCount: 3, tags: ["VIP"], notes: "Booth" } });
    await prisma.guest.update({
      where: { id: dupe.id },
      data: { phone: "2", email: "d@x.test", visitCount: 2, tags: ["VIP", "Allergy"], notes: "Nuts", specialOccasion: "Birthday", specialOccasionDate: "03-14" },
    });
    await visit(dupe.id);

    const res = await manager.post(`/api/guests/${keep.id}/merge`, { duplicateId: dupe.id });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      firstName: "Keep", phone: "1", email: "d@x.test", visitCount: 5, tags: ["VIP", "Allergy"], autoTags: ["Regular"],
      notes: "Booth\n\nNuts", specialOccasion: "Birthday", specialOccasionDate: "03-14",
    });
    expect(await prisma.guest.count()).toBe(1);
    expect(await prisma.reservation.count({ where: { guestId: keep.id } })).toBe(1);
  });

  it("refuses merging a guest with themselves, and hosts", async () => {
    const [manager, host, guest, other] = [await as("MANAGER"), await as("HOST"), await makeGuest(), await makeGuest()];
    expect((await manager.post(`/api/guests/${guest.id}/merge`, { duplicateId: guest.id })).status).toBe(400);
    expect((await host.post(`/api/guests/${guest.id}/merge`, { duplicateId: other.id })).status).toBe(403);
  });
});

describe("deleting a guest", () => {
  it("wipes what identifies them, keeps the visit, and hides them", async () => {
    const [manager, guest] = [await as("MANAGER"), await makeGuest("Findme")];
    await prisma.guest.update({ where: { id: guest.id }, data: { phone: "555", email: "f@x.test", notes: "Private" } });
    await visit(guest.id, { generalNote: "Findme's birthday" });

    expect((await manager.del(`/api/guests/${guest.id}`)).status).toBe(204);
    const stored = JSON.stringify([await prisma.guest.findMany(), await prisma.reservation.findMany()]);
    expect(stored).not.toMatch(/Findme|555|f@x\.test|Private/);
    expect(await prisma.reservation.count()).toBe(1);
    expect((await manager.get("/api/guests")).body).toEqual([]);
    expect((await manager.get(`/api/guests/${guest.id}`)).status).toBe(404);
    expect((await manager.post("/api/reservations", { guestId: guest.id, partySize: 2, dateTime: at(19) })).status).toBe(400);
  });

  it("waits for open bookings, and isn't for hosts", async () => {
    const [manager, host, guest] = [await as("MANAGER"), await as("HOST"), await makeGuest()];
    await visit(guest.id, { status: "BOOKED", dateTime: at(19) });
    expect((await host.del(`/api/guests/${guest.id}`)).status).toBe(403);
    expect((await manager.del(`/api/guests/${guest.id}`)).status).toBe(409);
  });
});
