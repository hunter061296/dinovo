import type { Restaurant } from "@prisma/client";
import type { ScopedDb } from "./tenant";
import { findShiftForDateTime } from "./shiftMatch";
import { addDaysToISODate, todayISODate, toZonedISODate } from "./time";

// The client shows the message and, if staff go ahead, resends the request with `confirmed: true`.
export const CONFIRM_BOOKING_TIME = "CONFIRM_BOOKING_TIME";

export type BookingTimeProblem = { error: string; status: 400 } | { error: string; status: 409; code: typeof CONFIRM_BOOKING_TIME };

// Is this a time the restaurant takes bookings for? A day that's already over is always refused.
// Earlier today is fine, since hosts write up parties late. Everything else is probably a typo but
// might be a favor to a regular, so staff can confirm it and carry on.
export async function checkBookingTime(
  db: ScopedDb,
  restaurant: Pick<Restaurant, "timezone" | "maxAdvanceDays">,
  dateTime: Date,
  confirmed: boolean,
): Promise<BookingTimeProblem | null> {
  const date = toZonedISODate(dateTime, restaurant.timezone);
  const today = todayISODate(restaurant.timezone);
  if (date < today) return { error: "That date has already passed", status: 400 };
  if (confirmed) return null;

  const problems: string[] = [];
  const closure = await db.closure.findFirst({ where: { date } });
  if (closure) {
    problems.push(`The restaurant is closed that day${closure.reason ? ` (${closure.reason})` : ""}.`);
  } else if (!(await findShiftForDateTime(db, restaurant.timezone, dateTime)) && (await db.shift.count()) > 0) {
    // With no shifts set up at all there are no opening hours to be outside of.
    problems.push("That time is outside your opening hours.");
  }
  if (date > addDaysToISODate(today, restaurant.maxAdvanceDays)) {
    problems.push(`That's more than ${restaurant.maxAdvanceDays} days ahead.`);
  }
  return problems.length > 0 ? { error: problems.join(" "), status: 409, code: CONFIRM_BOOKING_TIME } : null;
}
