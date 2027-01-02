import {
  ADMIN_PANEL_ROLES,
  canViewAdminPanel,
  isHelperGrade,
  isStaffGrade,
  isSuperuserGrade,
  STAFF_ROLES,
} from '@/lib/roles';
import { isStaff, isSuperuser } from '@/pages/api/utils/staffAuth';
import { UserRole } from '@prisma/client';
import { describe, expect, it } from 'vitest';

describe('roles', () => {
  it.each([
    ['ADMIN', true, false, false, true],
    ['SUPERUSER', true, true, false, true],
    ['HELPER', false, false, true, true],
    ['FREE', false, false, false, false],
    [undefined, false, false, false, false],
    [null, false, false, false, false],
  ])(
    '%s -> staff %s, superuser %s, helper %s, panel %s',
    (grade, staff, su, helper, panel) => {
      expect(isStaffGrade(grade)).toBe(staff);
      expect(isSuperuserGrade(grade)).toBe(su);
      expect(isHelperGrade(grade)).toBe(helper);
      expect(canViewAdminPanel(grade)).toBe(panel);
    },
  );

  it('role lists match the checks', () => {
    const all = Object.values(UserRole);
    expect([...STAFF_ROLES].sort()).toEqual(all.filter(isStaffGrade).sort());
    expect([...ADMIN_PANEL_ROLES].sort()).toEqual(
      all.filter(canViewAdminPanel).sort(),
    );
  });

  it('server helpers agree with the shared ones', () => {
    expect(isStaff('ADMIN' as never)).toBe(true);
    expect(isStaff('HELPER' as never)).toBe(false);
    expect(isSuperuser('ADMIN' as never)).toBe(false);
    expect(isSuperuser('SUPERUSER' as never)).toBe(true);
  });
});
