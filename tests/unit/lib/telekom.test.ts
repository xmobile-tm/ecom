import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  getTelekomBalance,
  getTelekomBalanceReport,
  saveTelekomBalance,
} from '@/lib/telekom';

const { upsert, findUnique } = vi.hoisted(() => ({
  upsert: vi.fn(),
  findUnique: vi.fn(),
}));

vi.mock('@/lib/dbClient', () => ({
  default: { telekomBalance: { upsert, findUnique } },
}));

describe('telekom balance store', () => {
  beforeEach(() => vi.clearAllMocks());

  it('overwrites the single row on save', async () => {
    const at = new Date('2026-12-18T05:00:00Z');
    upsert.mockResolvedValue({ id: 1, balance: 150.25, reportedAt: at });

    const report = await saveTelekomBalance(150.25, at);

    expect(upsert).toHaveBeenCalledWith({
      where: { id: 1 },
      update: { balance: 150.25, reportedAt: at },
      create: { id: 1, balance: 150.25, reportedAt: at },
    });
    expect(report).toEqual({ balance: 150.25, reportedAt: at });
  });

  it('returns null when nothing was reported yet', async () => {
    findUnique.mockResolvedValue(null);
    expect(await getTelekomBalanceReport()).toBeNull();
    expect(await getTelekomBalance()).toBeNull();
  });

  it('returns the floored balance for display', async () => {
    findUnique.mockResolvedValue({
      id: 1,
      balance: 123.789,
      reportedAt: new Date(),
    });
    expect(await getTelekomBalance()).toBe(123);
  });
});
