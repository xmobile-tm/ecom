import { createMocks } from 'node-mocks-http';
import type { NextApiRequest, NextApiResponse } from 'next';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import handler from '@/pages/api/telekom/balance.page';

const { saveTelekomBalance } = vi.hoisted(() => ({
  saveTelekomBalance: vi.fn(),
}));

vi.mock('@/lib/telekom', () => ({ saveTelekomBalance }));

const SECRET = 'a'.repeat(64);

async function call(opts: {
  method?: 'GET' | 'POST' | 'OPTIONS';
  auth?: string;
  body?: unknown;
}) {
  const { req, res } = createMocks<NextApiRequest, NextApiResponse>({
    method: opts.method ?? 'POST',
    headers: opts.auth ? { authorization: opts.auth } : {},
    body: opts.body as any,
  });
  await handler(req, res);
  return res;
}

describe('POST /api/telekom/balance', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('TELEKOM_BALANCE_PUSH_SECRET', SECRET);
    saveTelekomBalance.mockResolvedValue({
      balance: 12.5,
      reportedAt: new Date('2026-12-18T05:00:00Z'),
    });
  });

  it('saves the balance for the right secret', async () => {
    const res = await call({
      auth: `Bearer ${SECRET}`,
      body: { balance: 12.5 },
    });
    expect(res._getStatusCode()).toBe(200);
    expect(saveTelekomBalance).toHaveBeenCalledWith(12.5);
    expect(res._getJSONData().success).toBe(true);
  });

  it.each([
    ['no header', undefined],
    ['wrong secret', `Bearer ${'b'.repeat(64)}`],
    ['shorter secret', 'Bearer abc'],
    ['not a bearer', SECRET],
  ])('rejects %s', async (_name, auth) => {
    const res = await call({ auth, body: { balance: 12.5 } });
    expect(res._getStatusCode()).toBe(401);
    expect(saveTelekomBalance).not.toHaveBeenCalled();
  });

  it('rejects everything when the secret is not configured', async () => {
    vi.stubEnv('TELEKOM_BALANCE_PUSH_SECRET', '');
    const res = await call({ auth: 'Bearer ', body: { balance: 12.5 } });
    expect(res._getStatusCode()).toBe(401);
    expect(saveTelekomBalance).not.toHaveBeenCalled();
  });

  it.each([
    [{}],
    [{ balance: '12.5' }],
    [{ balance: null }],
    [{ balance: 1e12 }],
    [undefined],
  ])('rejects a bad body %j', async (body) => {
    const res = await call({ auth: `Bearer ${SECRET}`, body });
    expect(res._getStatusCode()).toBe(400);
    expect(saveTelekomBalance).not.toHaveBeenCalled();
  });

  it('only accepts POST', async () => {
    const res = await call({ method: 'GET', auth: `Bearer ${SECRET}` });
    expect(res._getStatusCode()).toBe(405);
  });

  it('answers 500 when the save fails', async () => {
    saveTelekomBalance.mockRejectedValue(new Error('db'));
    const res = await call({ auth: `Bearer ${SECRET}`, body: { balance: 1 } });
    expect(res._getStatusCode()).toBe(500);
  });
});
