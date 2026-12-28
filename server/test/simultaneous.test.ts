import { describe, expect, it } from "vitest";
import { prisma } from "../src/lib/prisma";
import { RESTAURANT_ID, as, at, makeGuest, makeTable } from "./helpers";

// Each case repeats, since a race that's only usually lost would otherwise pass by luck.
const ROUNDS = 10;
const statuses = (results: { status: number }[]) => results.map((r) => r.status).sort();

describe("two hosts saving at the same moment", () => {
  it("lets only one of them book a table", async () => {
    const [a, b, guest] = [await as("HOST"), await as("HOST"), await makeGuest()];
    for (let i = 0; i < ROUNDS; i++) {
      const table = await makeTable();
      const body = { guestId: guest.id, partySize: 2, dateTime: at(19), tableId: table.id };
      expect(statuses(await Promise.all([a.post("/api/reservations", body), b.post("/api/reservations", body)]))).toEqual([201, 409]);
      expect(await prisma.reservation.count({ where: { tableId: table.id } })).toBe(1);
    }
  });

  it("lets only one of two reservations move onto a table", async () => {
    const [host, guest] = [await as("HOST"), await makeGuest()];
    for (let i = 0; i < ROUNDS; i++) {
      const table = await makeTable();
      const [r1, r2] = await Promise.all(
        [1, 2].map(() => prisma.reservation.create({ data: { restaurantId: RESTAURANT_ID, guestId: guest.id, partySize: 2, dateTime: at(19) } })),
      );
      const move = (id: string) => host.patch(`/api/reservations/${id}`, { tableId: table.id });
      expect(statuses(await Promise.all([move(r1.id), move(r2.id)]))).toEqual([200, 409]);
    }
  });

  it("never both books and blocks a table", async () => {
    const [host, guest] = [await as("HOST"), await makeGuest()];
    for (let i = 0; i < ROUNDS; i++) {
      const table = await makeTable();
      const results = await Promise.all([
        host.post("/api/reservations", { guestId: guest.id, partySize: 2, dateTime: at(19), tableId: table.id }),
        host.post("/api/table-blocks", { tableId: table.id, startsAt: at(18), endsAt: at(20) }),
      ]);
      expect(statuses(results)).toEqual([201, 409]);
    }
  });

  it("copes with a burst of bookings for different tables", async () => {
    const [host, guest] = [await as("HOST"), await makeGuest()];
    const tables = await Promise.all(Array.from({ length: 30 }, () => makeTable()));
    const results = await Promise.all(
      tables.map((t) => host.post("/api/reservations", { guestId: guest.id, partySize: 2, dateTime: at(19), tableId: t.id })),
    );
    expect(results.every((r) => r.status === 201)).toBe(true);
  });
});
