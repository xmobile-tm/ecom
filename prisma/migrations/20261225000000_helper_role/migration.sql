-- AlterEnum
-- Before ADMIN so that ordering by grade keeps staff first, then Helpers.
ALTER TYPE "UserRole" ADD VALUE 'HELPER' BEFORE 'ADMIN';
