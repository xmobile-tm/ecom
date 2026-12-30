import { describe, expect, it, vi } from 'vitest';

import { isStaffUser } from '@/lib/fcm/fcmService';

const findUnique = vi.hoisted(() => vi.fn());

vi.mock('@/lib/dbClient', () => ({ default: { user: { findUnique } } }));

// Decides whether a push opens the admin chat or the customer's.
describe('isStaffUser', () => {
  it.each([
    ['ADMIN', true],
    ['SUPERUSER', true],
    ['HELPER', false],
    ['FREE', false],
  ])('%s: %s', async (grade, staff) => {
    findUnique.mockResolvedValue({ grade });
    expect(await isStaffUser('u1')).toBe(staff);
  });
});
