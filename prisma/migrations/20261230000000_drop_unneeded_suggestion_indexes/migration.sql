-- These tables stay small, and few suggestions wait at once, so the index on
-- status and date is enough.

-- DropIndex
DROP INDEX "Suggestion_authorId_status_idx";

-- DropIndex
DROP INDEX "Suggestion_groupId_idx";

-- DropIndex
DROP INDEX "Suggestion_itemType_itemId_idx";

-- DropIndex
DROP INDEX "Suggestion_scopeKeys_idx";

-- DropIndex
DROP INDEX "Suggestion_deletesKeys_idx";

-- DropIndex
DROP INDEX "SuggestionLock_suggestionId_idx";
