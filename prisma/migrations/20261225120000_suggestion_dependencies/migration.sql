-- CreateTable
CREATE TABLE "_SuggestionDependency" (
    "A" TEXT NOT NULL,
    "B" TEXT NOT NULL
);

-- CreateIndex
CREATE UNIQUE INDEX "_SuggestionDependency_AB_unique" ON "_SuggestionDependency"("A", "B");

-- CreateIndex
CREATE INDEX "_SuggestionDependency_B_index" ON "_SuggestionDependency"("B");

-- AddForeignKey
ALTER TABLE "_SuggestionDependency" ADD CONSTRAINT "_SuggestionDependency_A_fkey" FOREIGN KEY ("A") REFERENCES "Suggestion"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "_SuggestionDependency" ADD CONSTRAINT "_SuggestionDependency_B_fkey" FOREIGN KEY ("B") REFERENCES "Suggestion"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Keep the existing links: "A" is the parent, "B" the child.
INSERT INTO "_SuggestionDependency" ("A", "B")
SELECT "parentId", "id" FROM "Suggestion" WHERE "parentId" IS NOT NULL;

-- DropForeignKey
ALTER TABLE "Suggestion" DROP CONSTRAINT "Suggestion_parentId_fkey";

-- DropIndex
DROP INDEX "Suggestion_parentId_idx";

-- AlterTable
ALTER TABLE "Suggestion" DROP COLUMN "parentId";
