// Role checks shared by server and client code. Kept free of Prisma and other
// server-only imports so the browser bundle can use it too (staffAuth.ts can't).
import type { UserRole } from '@prisma/client';

/** Real staff, for Prisma `grade: { in: ... }` filters (who is counted and notified). */
export const STAFF_ROLES: UserRole[] = ['ADMIN', 'SUPERUSER'];

/** Everyone who may look at the admin panel. */
export const ADMIN_PANEL_ROLES: UserRole[] = ['HELPER', 'ADMIN', 'SUPERUSER'];

/**
 * `code` of the 403 a HELPER gets for a change they may not make directly, so
 * the UI can say so in the user's language.
 */
export const HELPER_NEEDS_APPROVAL = 'HELPER_NEEDS_APPROVAL';

/**
 * ADMIN or SUPERUSER: real shop staff, who are counted, notified and may change
 * things. A HELPER is deliberately not staff.
 */
export function isStaffGrade(grade: string | null | undefined): boolean {
  return grade === 'ADMIN' || grade === 'SUPERUSER';
}

/** SUPERUSER only. */
export function isSuperuserGrade(grade: string | null | undefined): boolean {
  return grade === 'SUPERUSER';
}

/** HELPER: sees what an Admin sees, but changes need approval. */
export function isHelperGrade(grade: string | null | undefined): boolean {
  return grade === 'HELPER';
}

/** HELPER, ADMIN or SUPERUSER. For looking only, never for allowing a write. */
export function canViewAdminPanel(grade: string | null | undefined): boolean {
  return isHelperGrade(grade) || isStaffGrade(grade);
}
