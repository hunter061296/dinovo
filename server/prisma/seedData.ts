import { PrismaClient, TableShape, ReservationStatus } from "@prisma/client";
import { hashPassword, PUBLIC_DEV_PASSWORD } from "../src/lib/passwords";
import { defaultTimezone } from "../src/lib/legacyTimezone";
import { addDaysToISODate, dayOfWeekForISODate, todayISODate, zonedDateTime } from "../src/lib/time";

// Minutes-from-midnight helpers keep the pacing/shift math in Phase 8 simple integer arithmetic.
const mins = (h: number, m = 0) => h * 60 + m;

// Shared by prisma/seed.ts (local dev — always wipes and reseeds) and
// prisma/seedIfEmpty.ts (production deploy — only runs against an empty database).
export async function seedDatabase(prisma: PrismaClient) {
  console.log("Clearing existing data...");
  await prisma.reservation.deleteMany();
  await prisma.waitlistEntry.deleteMany();
  await prisma.tableBlock.deleteMany();
  await prisma.tableCombination.deleteMany();
  await prisma.turnTime.deleteMany();
  await prisma.pacingRule.deleteMany();
  await prisma.shift.deleteMany();
  await prisma.guest.deleteMany();
  await prisma.restaurantTable.deleteMany();
  await prisma.section.deleteMany();
  await prisma.closure.deleteMany();
  await prisma.user.deleteMany();
  await prisma.restaurant.deleteMany();

  // ---------- Restaurant ----------
  const tz = defaultTimezone();
  const restaurant = await prisma.restaurant.create({ data: { name: "Dinovo Demo", timezone: tz } });
  const restaurantId = restaurant.id;

  // ---------- Users ----------
  console.log("Seeding users...");
  const passwordHash = await hashPassword(PUBLIC_DEV_PASSWORD);
  const admin = await prisma.user.create({
    data: { restaurantId, email: "admin@dinovo.test", passwordHash, name: "Alex Admin", role: "ADMIN", isPlatformAdmin: true },
  });
  await prisma.user.create({
    data: { restaurantId, email: "manager@dinovo.test", passwordHash, name: "Morgan Manager", role: "MANAGER" },
  });
  const host = await prisma.user.create({
    data: { restaurantId, email: "host@dinovo.test", passwordHash, name: "Harper Host", role: "HOST" },
  });

  // ---------- Floor plan sections ----------
  console.log("Seeding sections...");
  const [barSection, mainSection, patioSection] = await Promise.all([
    prisma.section.create({ data: { restaurantId, name: "Bar", position: 0 } }),
    prisma.section.create({ data: { restaurantId, name: "Main Dining", position: 1 } }),
    prisma.section.create({ data: { restaurantId, name: "Patio", position: 2 } }),
  ]);

  // ---------- Floor plan (14 tables, varied sizes/shapes, laid out on a grid) ----------
  console.log("Seeding floor plan...");
  const tableDefs: { number: number; capacity: number; shape: TableShape; x: number; y: number; section: string }[] = [
    { number: 1, capacity: 2, shape: "ROUND", x: 60, y: 60, section: barSection.id },
    { number: 2, capacity: 2, shape: "ROUND", x: 180, y: 60, section: barSection.id },
    { number: 3, capacity: 2, shape: "SQUARE", x: 300, y: 60, section: barSection.id },
    { number: 4, capacity: 4, shape: "SQUARE", x: 60, y: 180, section: mainSection.id },
    { number: 5, capacity: 4, shape: "SQUARE", x: 180, y: 180, section: mainSection.id },
    { number: 6, capacity: 4, shape: "ROUND", x: 300, y: 180, section: mainSection.id },
    { number: 7, capacity: 4, shape: "ROUND", x: 420, y: 180, section: mainSection.id },
    { number: 8, capacity: 6, shape: "RECTANGLE", x: 60, y: 320, section: patioSection.id },
    { number: 9, capacity: 6, shape: "RECTANGLE", x: 220, y: 320, section: patioSection.id },
    { number: 10, capacity: 8, shape: "RECTANGLE", x: 420, y: 320, section: patioSection.id },
    { number: 11, capacity: 2, shape: "SQUARE", x: 420, y: 60, section: barSection.id },
    { number: 12, capacity: 4, shape: "SQUARE", x: 540, y: 180, section: mainSection.id },
    { number: 13, capacity: 2, shape: "ROUND", x: 540, y: 60, section: barSection.id },
    { number: 14, capacity: 10, shape: "RECTANGLE", x: 620, y: 320, section: patioSection.id },
  ];
  const tables = await Promise.all(
    tableDefs.map((t) =>
      prisma.restaurantTable.create({
        data: {
          restaurantId,
          number: t.number,
          capacity: t.capacity,
          shape: t.shape,
          positionX: t.x,
          positionY: t.y,
          sectionId: t.section,
        },
      })
    )
  );

  // ---------- Table combinations (pushed-together tables for big parties) ----------
  console.log("Seeding table combinations...");
  const byNumber = (n: number) => tables.find((t) => t.number === n)!;
  await prisma.tableCombination.create({
    data: { restaurantId, capacity: 8, tables: { connect: [{ id: byNumber(4).id }, { id: byNumber(5).id }] } },
  });
  await prisma.tableCombination.create({
    data: { restaurantId, capacity: 12, tables: { connect: [{ id: byNumber(8).id }, { id: byNumber(9).id }] } },
  });

  // ---------- Guests (19 profiles, varied visit history/tags) ----------
  // `autoTags` here mirrors what server/src/lib/guestTags.ts would compute (visitCount >= 5 =>
  // "Regular", 60+ days since last completed visit + previously-Regular-or-visitCount >= 3 =>
  // "Lapsing") — seeded directly since these guests aren't going through a live COMPLETED
  // transition. `tags` stays separate/host-set, including a couple of guests manually tagged
  // "Regular" below the auto threshold to show the two are independent.
  console.log("Seeding guests...");
  const guestDefs = [
    { firstName: "Emma", lastName: "Johnson", phone: "555-0101", email: "emma.johnson@example.com", visitCount: 12, tags: ["VIP", "Regular"], autoTags: ["Regular"], specialOccasion: "Anniversary", specialOccasionDate: "03-14" },
    { firstName: "Liam", lastName: "Smith", phone: "555-0102", email: "liam.smith@example.com", visitCount: 3, tags: ["Regular"], autoTags: [] },
    { firstName: "Olivia", lastName: "Williams", phone: "555-0103", email: "olivia.w@example.com", visitCount: 0, tags: [], autoTags: [] },
    { firstName: "Noah", lastName: "Brown", phone: "555-0104", email: "noah.brown@example.com", visitCount: 7, tags: ["Allergy"], notes: "Severe peanut allergy — always confirm with kitchen.", autoTags: ["Regular"] },
    { firstName: "Ava", lastName: "Jones", phone: "555-0105", email: "ava.jones@example.com", visitCount: 25, tags: ["VIP"], autoTags: ["Regular"] },
    { firstName: "Elijah", lastName: "Garcia", phone: "555-0106", email: "elijah.g@example.com", visitCount: 1, tags: [], autoTags: [] },
    { firstName: "Sophia", lastName: "Miller", phone: "555-0107", email: "sophia.miller@example.com", visitCount: 4, tags: ["Regular"], autoTags: [] },
    { firstName: "Mason", lastName: "Davis", phone: "555-0108", email: "mason.davis@example.com", visitCount: 0, tags: [], autoTags: [] },
    { firstName: "Isabella", lastName: "Rodriguez", phone: "555-0109", email: "isabella.r@example.com", visitCount: 9, tags: ["Regular", "Large Party"], autoTags: ["Regular"], specialOccasion: "Birthday", specialOccasionDate: "11-02" },
    { firstName: "James", lastName: "Martinez", phone: "555-0110", email: "james.martinez@example.com", visitCount: 2, tags: [], autoTags: [] },
    { firstName: "Mia", lastName: "Hernandez", phone: "555-0111", email: "mia.h@example.com", visitCount: 15, tags: ["VIP", "Regular"], autoTags: ["Regular"] },
    { firstName: "Benjamin", lastName: "Lopez", phone: "555-0112", email: "ben.lopez@example.com", visitCount: 5, tags: [], autoTags: ["Regular"] },
    { firstName: "Charlotte", lastName: "Gonzalez", phone: "555-0113", email: "charlotte.g@example.com", visitCount: 0, tags: [], autoTags: [] },
    { firstName: "Lucas", lastName: "Wilson", phone: "555-0114", email: "lucas.wilson@example.com", visitCount: 6, tags: ["Allergy"], notes: "Gluten intolerant.", autoTags: ["Regular"] },
    { firstName: "Amelia", lastName: "Anderson", phone: "555-0115", email: "amelia.a@example.com", visitCount: 18, tags: ["VIP", "Regular"], autoTags: ["Regular"] },
    { firstName: "Henry", lastName: "Thomas", phone: "555-0116", email: "henry.thomas@example.com", visitCount: 1, tags: [], autoTags: [] },
    { firstName: "Evelyn", lastName: "Taylor", phone: "555-0117", email: "evelyn.taylor@example.com", visitCount: 3, tags: ["Large Party"], autoTags: [] },
    { firstName: "Alexander", lastName: "Moore", phone: "555-0118", email: "alex.moore@example.com", visitCount: 0, tags: [], autoTags: [] },
    // visitCount 4 is below the Regular threshold but above LAPSING_MIN_VISITS, and their last
    // completed visit (seeded separately below) is 75 days ago — demonstrates "Lapsing" on its own.
    { firstName: "Grace", lastName: "Lee", phone: "555-0119", email: "grace.lee@example.com", visitCount: 4, tags: [], autoTags: ["Lapsing"] },
    // noShowCount 2 meets FREQUENT_NO_SHOW_THRESHOLD (see server/src/lib/guestTags.ts) — two
    // matching NO_SHOW reservations are seeded separately below.
    { firstName: "Oscar", lastName: "Ruiz", phone: "555-0120", email: "oscar.ruiz@example.com", visitCount: 3, tags: [], autoTags: ["Frequent no-show"], noShowCount: 2 },
  ];
  const guests = await Promise.all(guestDefs.map((g) => prisma.guest.create({ data: { restaurantId, ...g } })));

  // ---------- Shifts ----------
  console.log("Seeding shifts...");
  // "Today" is the restaurant's calendar day (see src/lib/time.ts), so a
  // server running in UTC still seeds a sensible local lunch and dinner.
  const todayISO = todayISODate(tz);
  const todayDayOfWeek = dayOfWeekForISODate(todayISO);
  const lunch = await prisma.shift.create({
    data: { restaurantId, name: "Lunch", dayOfWeek: todayDayOfWeek, startMinutes: mins(11), endMinutes: mins(15) },
  });
  const dinner = await prisma.shift.create({
    data: { restaurantId, name: "Dinner", dayOfWeek: todayDayOfWeek, startMinutes: mins(17), endMinutes: mins(22) },
  });

  // ---------- Turn times (house defaults by party size, plus a faster lunch) ----------
  console.log("Seeding turn times...");
  await prisma.turnTime.createMany({
    data: [
      { restaurantId, shiftId: null, maxPartySize: 2, minutes: 75 },
      { restaurantId, shiftId: null, maxPartySize: 4, minutes: 90 },
      { restaurantId, shiftId: null, maxPartySize: 6, minutes: 105 },
      { restaurantId, shiftId: null, maxPartySize: 12, minutes: 120 },
      { restaurantId, shiftId: lunch.id, maxPartySize: 2, minutes: 50 },
      { restaurantId, shiftId: lunch.id, maxPartySize: 4, minutes: 60 },
      { restaurantId, shiftId: lunch.id, maxPartySize: 12, minutes: 75 },
    ],
  });

  // ---------- Pacing rules (30-min slots, sensible cover/party caps) ----------
  console.log("Seeding pacing rules...");
  const lunchSlots = [mins(11), mins(11, 30), mins(12), mins(12, 30), mins(13), mins(13, 30), mins(14), mins(14, 30)];
  const dinnerSlots = [mins(17), mins(17, 30), mins(18), mins(18, 30), mins(19), mins(19, 30), mins(20), mins(20, 30), mins(21), mins(21, 30)];
  await Promise.all([
    ...lunchSlots.map((slot) =>
      prisma.pacingRule.create({ data: { restaurantId, shiftId: lunch.id, timeSlotMinutes: slot, maxCovers: 24, maxPartySize: 8 } })
    ),
    ...dinnerSlots.map((slot) =>
      prisma.pacingRule.create({
        // Peak dinner slots (6:30-8:30pm) get a tighter cap to model a busy Friday night.
        data: {
          restaurantId,
          shiftId: dinner.id,
          timeSlotMinutes: slot,
          maxCovers: slot >= mins(18, 30) && slot <= mins(20, 30) ? 32 : 40,
          maxPartySize: 10,
        },
      })
    ),
  ]);

  // ---------- Reservations (a day's worth across lunch + dinner) ----------
  console.log("Seeding reservations...");
  const at = (h: number, m = 0) => zonedDateTime(todayISO, h * 60 + m, tz);

  const statusCycle: ReservationStatus[] = ["BOOKED", "SEATED", "COMPLETED", "BOOKED", "CANCELLED", "NO_SHOW", "BOOKED", "COMPLETED"];

  const reservationDefs = [
    { guest: guests[0], party: 2, time: at(11, 30), table: tables[0], shift: lunch },
    { guest: guests[1], party: 4, time: at(12, 0), table: tables[3], shift: lunch },
    { guest: guests[2], party: 2, time: at(12, 30), table: tables[1], shift: lunch },
    {
      guest: guests[3],
      party: 6,
      time: at(12, 30),
      table: tables[7],
      shift: lunch,
      foodDrinkNote: "Peanut allergy — confirm with kitchen.",
    },
    { guest: guests[4], party: 4, time: at(13, 0), table: tables[4], shift: lunch },
    { guest: guests[5], party: 2, time: at(13, 30), table: tables[2], shift: lunch },
    { guest: guests[6], party: 8, time: at(13, 30), table: tables[9], shift: lunch },
    { guest: guests[7], party: 2, time: at(14, 0), table: null, shift: lunch },
    { guest: guests[8], party: 6, time: at(17, 30), table: tables[8], shift: dinner },
    { guest: guests[9], party: 2, time: at(18, 0), table: tables[10], shift: dinner },
    { guest: guests[10], party: 4, time: at(18, 0), table: tables[5], shift: dinner },
    { guest: guests[11], party: 4, time: at(18, 30), table: tables[6], shift: dinner },
    {
      guest: guests[12],
      party: 2,
      time: at(19, 0),
      table: tables[12],
      shift: dinner,
      tags: ["Anniversary"],
      generalNote: "Celebrating their 10th anniversary — quiet table if possible.",
      seatingNote: "Requested a booth away from the kitchen.",
    },
    {
      guest: guests[13],
      party: 4,
      time: at(19, 0),
      table: tables[11],
      shift: dinner,
      foodDrinkNote: "Gluten intolerant.",
    },
    {
      guest: guests[14],
      party: 10,
      time: at(19, 30),
      table: tables[13],
      shift: dinner,
      tags: ["Business"],
      offerNote: "Comped dessert course per manager approval.",
      excludeFromPacing: true,
    },
    { guest: guests[15], party: 2, time: at(20, 0), table: null, shift: dinner },
    { guest: guests[16], party: 6, time: at(20, 30), table: null, shift: dinner },
    { guest: guests[17], party: 4, time: at(21, 0), table: null, shift: dinner },
  ];

  await Promise.all(
    reservationDefs.map((r, i) => {
      const status = statusCycle[i % statusCycle.length];
      // Seated/completed reservations get plausible seatedAt/completedAt timestamps so the
      // Phase 9 average-turn-time report has real data to show, not just a null placeholder.
      const seatedAt = status === "SEATED" || status === "COMPLETED" ? new Date(r.time.getTime() + 5 * 60_000) : null;
      const turnMinutes = 40 + r.party * 3;
      const completedAt = status === "COMPLETED" && seatedAt ? new Date(seatedAt.getTime() + turnMinutes * 60_000) : null;

      return prisma.reservation.create({
        data: {
          restaurantId,
          guestId: r.guest.id,
          partySize: r.party,
          dateTime: r.time,
          status,
          tableId: r.table?.id ?? null,
          shiftId: r.shift.id,
          tags: r.tags,
          generalNote: r.generalNote,
          offerNote: r.offerNote,
          foodDrinkNote: r.foodDrinkNote,
          seatingNote: r.seatingNote,
          excludeFromPacing: r.excludeFromPacing,
          createdById: i % 2 === 0 ? host.id : admin.id,
          seatedAt,
          completedAt,
        },
      });
    })
  );

  // An old completed visit for the "Lapsing" demo guest (Grace Lee) — dated well past the
  // 60-day threshold, separate from the "today" reservations above.
  const lapsingGuest = guests.find((g) => g.email === "grace.lee@example.com")!;
  const lapsingVisitTime = zonedDateTime(addDaysToISODate(todayISO, -75), mins(19), tz);
  const lapsingSeatedAt = new Date(lapsingVisitTime.getTime() + 5 * 60_000);
  await prisma.reservation.create({
    data: {
      restaurantId,
      guestId: lapsingGuest.id,
      partySize: 2,
      dateTime: lapsingVisitTime,
      status: "COMPLETED",
      tableId: null,
      shiftId: dinner.id,
      createdById: host.id,
      seatedAt: lapsingSeatedAt,
      completedAt: new Date(lapsingSeatedAt.getTime() + 50 * 60_000),
    },
  });

  // Two past no-shows for the "Frequent no-show" demo guest (Oscar Ruiz).
  const noShowGuest = guests.find((g) => g.email === "oscar.ruiz@example.com")!;
  await prisma.reservation.createMany({
    data: [20, 40].map((daysAgo) => ({
      restaurantId,
      guestId: noShowGuest.id,
      partySize: 2,
      dateTime: zonedDateTime(addDaysToISODate(todayISO, -daysAgo), mins(19), tz),
      status: "NO_SHOW" as ReservationStatus,
      tableId: null,
      shiftId: dinner.id,
      createdById: host.id,
    })),
  });

  // ---------- Table block (a VIP hold on the bar's table 2 through early dinner) ----------
  await prisma.tableBlock.create({
    data: { restaurantId, tableId: byNumber(2).id, startsAt: at(17), endsAt: at(19), reason: "Held for VIP", createdById: admin.id },
  });

  // ---------- Waitlist (a couple of active walk-ins) ----------
  console.log("Seeding waitlist...");
  await prisma.waitlistEntry.createMany({
    data: [
      { restaurantId, guestName: "Walk-in: Chris P.", phone: "555-0201", partySize: 2, quotedWaitMinutes: 15, status: "WAITING" },
      { restaurantId, guestName: "Walk-in: Dana T.", phone: "555-0202", partySize: 4, quotedWaitMinutes: 30, status: "WAITING" },
    ],
  });

  console.log("Seed complete.");
}
