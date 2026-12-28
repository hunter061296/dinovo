-- CreateTable
CREATE TABLE "restaurants" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "timezone" TEXT NOT NULL,
    "phone" TEXT,
    "address" TEXT,
    "website" TEXT,
    "maxAdvanceDays" INTEGER NOT NULL DEFAULT 90,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "restaurants_pkey" PRIMARY KEY ("id")
);

-- DropIndex
DROP INDEX "reservations_dateTime_idx";

-- DropIndex
DROP INDEX "restaurant_tables_number_key";

-- DropIndex
DROP INDEX "sections_name_key";

-- DropIndex
DROP INDEX "shifts_dayOfWeek_idx";

-- DropIndex
DROP INDEX "waitlist_entries_status_idx";

-- AlterTable
ALTER TABLE "guests" ADD COLUMN     "deletedAt" TIMESTAMP(3),
ADD COLUMN     "restaurantId" TEXT;

-- AlterTable
ALTER TABLE "pacing_rules" ADD COLUMN     "restaurantId" TEXT;

-- AlterTable
ALTER TABLE "reservations" ADD COLUMN     "restaurantId" TEXT;

-- AlterTable
ALTER TABLE "restaurant_tables" ADD COLUMN     "restaurantId" TEXT;

-- AlterTable
ALTER TABLE "sections" ADD COLUMN     "restaurantId" TEXT;

-- AlterTable
ALTER TABLE "shifts" ADD COLUMN     "restaurantId" TEXT;

-- AlterTable
ALTER TABLE "table_blocks" ADD COLUMN     "restaurantId" TEXT;

-- AlterTable
ALTER TABLE "table_combinations" ADD COLUMN     "restaurantId" TEXT;

-- AlterTable
ALTER TABLE "turn_times" ADD COLUMN     "restaurantId" TEXT;

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "isPlatformAdmin" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "restaurantId" TEXT;

-- AlterTable
ALTER TABLE "waitlist_entries" ADD COLUMN     "restaurantId" TEXT;

-- CreateTable
CREATE TABLE "closures" (
    "id" TEXT NOT NULL,
    "restaurantId" TEXT NOT NULL,
    "date" TEXT NOT NULL,
    "reason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "closures_pkey" PRIMARY KEY ("id")
);

-- Everything that exists today belongs to the one restaurant Dinovo ran until now. An empty
-- timezone is filled in from RESTAURANT_TIMEZONE when the server starts (lib/legacyTimezone.ts).
INSERT INTO "restaurants" ("id", "name", "timezone", "updatedAt")
SELECT gen_random_uuid()::text, 'My Restaurant', '', CURRENT_TIMESTAMP
WHERE EXISTS (SELECT 1 FROM "users");

UPDATE "guests" SET "restaurantId" = (SELECT "id" FROM "restaurants");
UPDATE "pacing_rules" SET "restaurantId" = (SELECT "id" FROM "restaurants");
UPDATE "reservations" SET "restaurantId" = (SELECT "id" FROM "restaurants");
UPDATE "restaurant_tables" SET "restaurantId" = (SELECT "id" FROM "restaurants");
UPDATE "sections" SET "restaurantId" = (SELECT "id" FROM "restaurants");
UPDATE "shifts" SET "restaurantId" = (SELECT "id" FROM "restaurants");
UPDATE "table_blocks" SET "restaurantId" = (SELECT "id" FROM "restaurants");
UPDATE "table_combinations" SET "restaurantId" = (SELECT "id" FROM "restaurants");
UPDATE "turn_times" SET "restaurantId" = (SELECT "id" FROM "restaurants");
UPDATE "users" SET "restaurantId" = (SELECT "id" FROM "restaurants");
UPDATE "waitlist_entries" SET "restaurantId" = (SELECT "id" FROM "restaurants");

ALTER TABLE "guests" ALTER COLUMN "restaurantId" SET NOT NULL;
ALTER TABLE "pacing_rules" ALTER COLUMN "restaurantId" SET NOT NULL;
ALTER TABLE "reservations" ALTER COLUMN "restaurantId" SET NOT NULL;
ALTER TABLE "restaurant_tables" ALTER COLUMN "restaurantId" SET NOT NULL;
ALTER TABLE "sections" ALTER COLUMN "restaurantId" SET NOT NULL;
ALTER TABLE "shifts" ALTER COLUMN "restaurantId" SET NOT NULL;
ALTER TABLE "table_blocks" ALTER COLUMN "restaurantId" SET NOT NULL;
ALTER TABLE "table_combinations" ALTER COLUMN "restaurantId" SET NOT NULL;
ALTER TABLE "turn_times" ALTER COLUMN "restaurantId" SET NOT NULL;
ALTER TABLE "users" ALTER COLUMN "restaurantId" SET NOT NULL;
ALTER TABLE "waitlist_entries" ALTER COLUMN "restaurantId" SET NOT NULL;

-- Whoever set this deployment up is the one who can add more restaurants to it.
UPDATE "users" SET "isPlatformAdmin" = true
WHERE "id" = (SELECT "id" FROM "users" WHERE "role" = 'ADMIN' AND "isActive" ORDER BY "createdAt" LIMIT 1);

-- CreateIndex
CREATE UNIQUE INDEX "closures_restaurantId_date_key" ON "closures"("restaurantId", "date");

-- CreateIndex
CREATE INDEX "guests_restaurantId_idx" ON "guests"("restaurantId");

-- CreateIndex
CREATE INDEX "pacing_rules_restaurantId_idx" ON "pacing_rules"("restaurantId");

-- CreateIndex
CREATE INDEX "reservations_restaurantId_dateTime_idx" ON "reservations"("restaurantId", "dateTime");

-- CreateIndex
CREATE UNIQUE INDEX "restaurant_tables_restaurantId_number_key" ON "restaurant_tables"("restaurantId", "number");

-- CreateIndex
CREATE UNIQUE INDEX "sections_restaurantId_name_key" ON "sections"("restaurantId", "name");

-- CreateIndex
CREATE INDEX "shifts_restaurantId_dayOfWeek_idx" ON "shifts"("restaurantId", "dayOfWeek");

-- CreateIndex
CREATE INDEX "table_blocks_restaurantId_idx" ON "table_blocks"("restaurantId");

-- CreateIndex
CREATE INDEX "table_combinations_restaurantId_idx" ON "table_combinations"("restaurantId");

-- CreateIndex
CREATE INDEX "turn_times_restaurantId_idx" ON "turn_times"("restaurantId");

-- CreateIndex
CREATE INDEX "users_restaurantId_idx" ON "users"("restaurantId");

-- CreateIndex
CREATE INDEX "waitlist_entries_restaurantId_status_idx" ON "waitlist_entries"("restaurantId", "status");

-- AddForeignKey
ALTER TABLE "closures" ADD CONSTRAINT "closures_restaurantId_fkey" FOREIGN KEY ("restaurantId") REFERENCES "restaurants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "users" ADD CONSTRAINT "users_restaurantId_fkey" FOREIGN KEY ("restaurantId") REFERENCES "restaurants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sections" ADD CONSTRAINT "sections_restaurantId_fkey" FOREIGN KEY ("restaurantId") REFERENCES "restaurants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "restaurant_tables" ADD CONSTRAINT "restaurant_tables_restaurantId_fkey" FOREIGN KEY ("restaurantId") REFERENCES "restaurants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "guests" ADD CONSTRAINT "guests_restaurantId_fkey" FOREIGN KEY ("restaurantId") REFERENCES "restaurants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shifts" ADD CONSTRAINT "shifts_restaurantId_fkey" FOREIGN KEY ("restaurantId") REFERENCES "restaurants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pacing_rules" ADD CONSTRAINT "pacing_rules_restaurantId_fkey" FOREIGN KEY ("restaurantId") REFERENCES "restaurants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "turn_times" ADD CONSTRAINT "turn_times_restaurantId_fkey" FOREIGN KEY ("restaurantId") REFERENCES "restaurants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "table_combinations" ADD CONSTRAINT "table_combinations_restaurantId_fkey" FOREIGN KEY ("restaurantId") REFERENCES "restaurants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "table_blocks" ADD CONSTRAINT "table_blocks_restaurantId_fkey" FOREIGN KEY ("restaurantId") REFERENCES "restaurants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reservations" ADD CONSTRAINT "reservations_restaurantId_fkey" FOREIGN KEY ("restaurantId") REFERENCES "restaurants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "waitlist_entries" ADD CONSTRAINT "waitlist_entries_restaurantId_fkey" FOREIGN KEY ("restaurantId") REFERENCES "restaurants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

