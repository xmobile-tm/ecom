// Role checks shared by server and client code. Kept free of Prisma and other
// server-only imports so the browser bundle can use it too (staffAuth.ts can't).

/** ADMIN or SUPERUSER: shop staff with catalog admin access. */
export function isStaffGrade(grade: string | null | undefined): boolean {
  return grade === 'ADMIN' || grade === 'SUPERUSER';
}

/** SUPERUSER only. */
export function isSuperuserGrade(grade: string | null | undefined): boolean {
  return grade === 'SUPERUSER';
}
