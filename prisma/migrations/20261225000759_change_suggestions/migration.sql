-- CreateEnum
CREATE TYPE "SuggestionStatus" AS ENUM ('WAITING', 'APPLYING', 'APPROVED', 'REJECTED', 'WITHDRAWN', 'REPLACED', 'OUTDATED', 'ALREADY_DONE', 'EXPIRED', 'FAILED');

-- CreateTable
CREATE TABLE "Suggestion" (
    "id" TEXT NOT NULL,
    "authorId" TEXT NOT NULL,
    "authorName" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "itemType" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "field" TEXT NOT NULL,
    "oldValue" JSONB NOT NULL,
    "newValue" JSONB NOT NULL,
    "liveValue" JSONB,
    "groupId" TEXT NOT NULL,
    "parentId" TEXT,
    "resultId" TEXT,
    "scopeKeys" TEXT[],
    "deletesKeys" TEXT[],
    "status" "SuggestionStatus" NOT NULL DEFAULT 'WAITING',
    "deciderId" TEXT,
    "deciderName" TEXT,
    "decidedAt" TIMESTAMP(3),
    "reason" TEXT,
    "failureReason" TEXT,
    "applyingSince" TIMESTAMP(3),
    "dismissedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Suggestion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SuggestionLock" (
    "key" TEXT NOT NULL,
    "suggestionId" TEXT NOT NULL,

    CONSTRAINT "SuggestionLock_pkey" PRIMARY KEY ("key")
);

-- CreateIndex
CREATE INDEX "Suggestion_status_createdAt_idx" ON "Suggestion"("status", "createdAt");

-- CreateIndex
CREATE INDEX "Suggestion_authorId_status_idx" ON "Suggestion"("authorId", "status");

-- CreateIndex
CREATE INDEX "Suggestion_groupId_idx" ON "Suggestion"("groupId");

-- CreateIndex
CREATE INDEX "Suggestion_parentId_idx" ON "Suggestion"("parentId");

-- CreateIndex
CREATE INDEX "Suggestion_itemType_itemId_idx" ON "Suggestion"("itemType", "itemId");

-- CreateIndex
CREATE INDEX "Suggestion_scopeKeys_idx" ON "Suggestion" USING GIN ("scopeKeys");

-- CreateIndex
CREATE INDEX "Suggestion_deletesKeys_idx" ON "Suggestion" USING GIN ("deletesKeys");

-- CreateIndex
CREATE INDEX "SuggestionLock_suggestionId_idx" ON "SuggestionLock"("suggestionId");

-- AddForeignKey
ALTER TABLE "Suggestion" ADD CONSTRAINT "Suggestion_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "Suggestion"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SuggestionLock" ADD CONSTRAINT "SuggestionLock_suggestionId_fkey" FOREIGN KEY ("suggestionId") REFERENCES "Suggestion"("id") ON DELETE CASCADE ON UPDATE CASCADE;
