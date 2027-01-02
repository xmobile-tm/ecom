-- CreateTable
CREATE TABLE "MascotConfig" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "master" TEXT NOT NULL DEFAULT 'staff',
    "settings" JSONB NOT NULL DEFAULT '{}',
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MascotConfig_pkey" PRIMARY KEY ("id")
);
