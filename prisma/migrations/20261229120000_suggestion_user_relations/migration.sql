-- AlterTable
ALTER TABLE "Suggestion" ALTER COLUMN "authorId" DROP NOT NULL;

-- Users already deleted for good: their ids would break the new constraints.
UPDATE "Suggestion" SET "authorId" = NULL
WHERE NOT EXISTS (SELECT 1 FROM "User" WHERE "User"."id" = "Suggestion"."authorId");
UPDATE "Suggestion" SET "deciderId" = NULL
WHERE NOT EXISTS (SELECT 1 FROM "User" WHERE "User"."id" = "Suggestion"."deciderId");

-- AddForeignKey
ALTER TABLE "Suggestion" ADD CONSTRAINT "Suggestion_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Suggestion" ADD CONSTRAINT "Suggestion_deciderId_fkey" FOREIGN KEY ("deciderId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
