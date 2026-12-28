import type { RestaurantDb, ScopedDb } from "./tenant";

// Arbitrary, but must stay the same everywhere: it identifies this lock within the database.
const TABLE_HOLD_LOCK_ID = 7_201_996;

// "Is the table free?" and "save the booking" have to happen as one step, or two hosts saving at
// the same moment both see a free table. Everything that puts a hold on a table (reservations and
// blocks) runs inside this lock, one at a time. One lock per restaurant's whole book, rather
// than one per table, is plenty and can't deadlock on combinations. It's released when
// the transaction ends. Inside `fn`, query through `tx` only.
export function withTableHoldLock<T>(db: RestaurantDb, restaurantId: string, fn: (tx: ScopedDb) => Promise<T>): Promise<T> {
  return db.$transaction(
    async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${TABLE_HOLD_LOCK_ID}::int, hashtext(${restaurantId}))`;
      return fn(tx);
    },
    { maxWait: 10_000, timeout: 10_000 },
  );
}
