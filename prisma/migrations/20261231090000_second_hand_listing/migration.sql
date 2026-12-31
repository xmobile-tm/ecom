-- CreateEnum
CREATE TYPE "SecondHandDevice" AS ENUM ('PHONE', 'TABLET', 'WATCH', 'CONSOLE');

-- CreateEnum
CREATE TYPE "SecondHandCondition" AS ENUM ('LIKE_NEW', 'EXCELLENT', 'GOOD', 'FAIR');

-- CreateEnum
CREATE TYPE "SecondHandSeller" AS ENUM ('XMOBILE', 'PRIVATE');

-- CreateEnum
CREATE TYPE "SecondHandStatus" AS ENUM ('WAITING', 'ACTIVE', 'SOLD', 'REJECTED');

-- CreateTable
CREATE TABLE "SecondHandListing" (
    "id" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "device" "SecondHandDevice" NOT NULL,
    "brandId" TEXT,
    "model" TEXT NOT NULL,
    "color" TEXT,
    "priceTmt" INTEGER NOT NULL,
    "imgUrls" TEXT[],
    "condition" "SecondHandCondition" NOT NULL,
    "repaired" TEXT NOT NULL,
    "waterDamage" TEXT NOT NULL,
    "defects" TEXT[],
    "included" TEXT[],
    "note" TEXT,
    "details" JSONB NOT NULL DEFAULT '{}',
    "warrantyDays" INTEGER,
    "accountRemoved" BOOLEAN NOT NULL DEFAULT false,
    "imei" TEXT,
    "seller" "SecondHandSeller" NOT NULL,
    "sellerName" TEXT,
    "sellerPhone" TEXT,
    "sellerCity" TEXT,
    "sellerAgreed" BOOLEAN NOT NULL DEFAULT false,
    "ownerId" TEXT,
    "status" "SecondHandStatus" NOT NULL DEFAULT 'WAITING',
    "expiresAt" TIMESTAMP(3),
    "soldAt" TIMESTAMP(3),
    "deletedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SecondHandListing_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "SecondHandListing_slug_key" ON "SecondHandListing"("slug");

-- CreateIndex
CREATE INDEX "SecondHandListing_status_deletedAt_createdAt_idx" ON "SecondHandListing"("status", "deletedAt", "createdAt");

-- CreateIndex
CREATE INDEX "SecondHandListing_brandId_idx" ON "SecondHandListing"("brandId");

-- CreateIndex
CREATE INDEX "SecondHandListing_ownerId_idx" ON "SecondHandListing"("ownerId");

-- AddForeignKey
ALTER TABLE "SecondHandListing" ADD CONSTRAINT "SecondHandListing_brandId_fkey" FOREIGN KEY ("brandId") REFERENCES "Brand"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SecondHandListing" ADD CONSTRAINT "SecondHandListing_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
