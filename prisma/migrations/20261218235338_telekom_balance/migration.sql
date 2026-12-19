-- AlterEnum
ALTER TYPE "NotificationType" ADD VALUE 'TELEKOM_BALANCE';

-- CreateTable
CREATE TABLE "TelekomBalance" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "balance" DOUBLE PRECISION NOT NULL,
    "reportedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TelekomBalance_pkey" PRIMARY KEY ("id")
);
