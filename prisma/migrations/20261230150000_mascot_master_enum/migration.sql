-- CreateEnum
CREATE TYPE "MascotMaster" AS ENUM ('off', 'staff', 'on');

-- AlterTable: keeps what was saved; anything unknown already counted as 'staff'.
ALTER TABLE "MascotConfig" ALTER COLUMN "master" DROP DEFAULT;
ALTER TABLE "MascotConfig" ALTER COLUMN "master" TYPE "MascotMaster" USING (
    CASE WHEN "master" IN ('off', 'staff', 'on') THEN "master" ELSE 'staff' END
)::"MascotMaster";
ALTER TABLE "MascotConfig" ALTER COLUMN "master" SET DEFAULT 'staff';
