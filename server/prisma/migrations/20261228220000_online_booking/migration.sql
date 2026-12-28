-- CreateEnum
CREATE TYPE "ReservationSource" AS ENUM ('STAFF', 'ONLINE');

-- AlterTable
ALTER TABLE "reservations" ADD COLUMN     "manageToken" TEXT,
ADD COLUMN     "source" "ReservationSource" NOT NULL DEFAULT 'STAFF';

-- AlterTable
ALTER TABLE "restaurants" ADD COLUMN     "onlineBooking" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "onlineMaxPartySize" INTEGER NOT NULL DEFAULT 8,
ADD COLUMN     "onlineMinNoticeMinutes" INTEGER NOT NULL DEFAULT 60,
ADD COLUMN     "slug" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "reservations_manageToken_key" ON "reservations"("manageToken");

-- CreateIndex
CREATE UNIQUE INDEX "restaurants_slug_key" ON "restaurants"("slug");

