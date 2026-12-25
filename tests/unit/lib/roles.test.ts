import { isStaffGrade, isSuperuserGrade } from '@/lib/roles';
import { isStaff, isSuperuser } from '@/pages/api/utils/staffAuth';
import { describe, expect, it } from 'vitest';

describe('roles', () => {
  it.each([
    ['ADMIN', true, false],
    ['SUPERUSER', true, true],
    ['FREE', false, false],
    [undefined, false, false],
    [null, false, false],
  ])('%s -> staff %s, superuser %s', (grade, staff, su) => {
    expect(isStaffGrade(grade)).toBe(staff);
    expect(isSuperuserGrade(grade)).toBe(su);
  });

  it('server helpers agree with the shared ones', () => {
    expect(isStaff('ADMIN' as never)).toBe(true);
    expect(isSuperuser('ADMIN' as never)).toBe(false);
    expect(isSuperuser('SUPERUSER' as never)).toBe(true);
  });
});
