import { prisma } from "./prisma";
import { isValidTimezone } from "./time";

// The zone given to the sample restaurant, and to the one that existed before restaurants had
// settings of their own. Everywhere else, the timezone comes from the restaurant's settings.
export function defaultTimezone(configured: string | undefined = process.env.RESTAURANT_TIMEZONE): string {
  const tz = configured?.trim() || Intl.DateTimeFormat().resolvedOptions().timeZone;
  if (!isValidTimezone(tz)) {
    throw new Error(`RESTAURANT_TIMEZONE "${tz}" is not a valid IANA timezone (e.g. "America/New_York")`);
  }
  return tz;
}

// A migration can't read environment variables, so the restaurant it created from existing data has
// an empty timezone until this runs. Called before the server starts accepting requests.
export async function fillLegacyTimezone(): Promise<void> {
  if ((await prisma.restaurant.count({ where: { timezone: "" } })) === 0) return;
  await prisma.restaurant.updateMany({ where: { timezone: "" }, data: { timezone: defaultTimezone() } });
}
