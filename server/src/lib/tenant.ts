import type { Restaurant } from "@prisma/client";
import { prisma } from "./prisma";

// Keeps restaurants apart. Routes never touch the plain `prisma` client: they use `req.db`, which
// adds "belongs to this restaurant" to every query it runs. Asking for another restaurant's record
// by id therefore behaves exactly as if it didn't exist, even in a route that forgot to check.
//
// What it can't see: ids inside a nested write or a foreign-key column (`sectionId`, `guestId`,
// `connect`). A route that stores an id from the request must first look it up through `req.db`.

type Args = { where?: object; data?: object | object[]; create?: object };

// Every operation routes use, by which arguments carry the restaurant. Anything not listed is refused
// rather than run unscoped.
const FILTERED = new Set([
  "findUnique", "findUniqueOrThrow", "findFirst", "findFirstOrThrow", "findMany",
  "update", "updateMany", "delete", "deleteMany", "count", "aggregate", "groupBy",
]);
const INSERTING = new Set(["create", "createMany"]);

export function scopeArgs(model: string, operation: string, args: Args, restaurantId: string): Args {
  // The restaurant's own row is keyed by `id`, and a route may only read or update it.
  if (model === "Restaurant") {
    if (!FILTERED.has(operation) || operation.startsWith("delete")) throw new Error(`Restaurant.${operation} isn't available here`);
    return { ...args, where: { ...args.where, id: restaurantId } };
  }
  const own = (row: object) => ({ ...row, restaurantId });
  if (FILTERED.has(operation)) {
    const scoped: Args = { ...args, where: own(args.where ?? {}) };
    // An update can't move a record to another restaurant either.
    if (args.data) scoped.data = own(args.data);
    return scoped;
  }
  if (INSERTING.has(operation)) {
    return { ...args, data: Array.isArray(args.data) ? args.data.map(own) : own(args.data ?? {}) };
  }
  if (operation === "upsert") {
    return { ...args, where: own(args.where ?? {}), create: own(args.create ?? {}) };
  }
  throw new Error(`${model}.${operation} isn't scoped to a restaurant`);
}

function createRestaurantDb(restaurantId: string) {
  return prisma.$extends({
    query: {
      $allModels: {
        $allOperations: ({ model, operation, args, query }) =>
          query(scopeArgs(model, operation, args as Args, restaurantId) as typeof args),
      },
    },
  });
}

export type RestaurantDb = ReturnType<typeof createRestaurantDb>;
// What helpers accept: the scoped client, or a transaction on it.
export type ScopedDb = Omit<RestaurantDb, "$connect" | "$disconnect" | "$on" | "$transaction" | "$use" | "$extends">;

const clients = new Map<string, RestaurantDb>();

export function restaurantDb(restaurantId: string): RestaurantDb {
  let db = clients.get(restaurantId);
  if (!db) {
    db = createRestaurantDb(restaurantId);
    clients.set(restaurantId, db);
  }
  return db;
}

