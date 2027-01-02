import type { NextApiRequest, NextApiResponse } from 'next';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import handler from '@/pages/api/user/index.page';
import { AUTH_REFRESH_COOKIE_NAME } from '@/pages/lib/constants';

const { findUniqueMock, verifyTokenMock } = vi.hoisted(() => ({
  findUniqueMock: vi.fn(),
  verifyTokenMock: vi.fn(),
}));

vi.mock('@/lib/dbClient', () => ({
  default: {
    user: {
      findUnique: findUniqueMock,
    },
    cartItem: {
      count: vi.fn(),
    },
  },
}));

vi.mock('@/pages/api/utils/authMiddleware', () => ({
  verifyToken: verifyTokenMock,
}));

function createMockReqRes(refreshToken = 'some-token') {
  const req = {
    method: 'GET',
    cookies: { [AUTH_REFRESH_COOKIE_NAME]: refreshToken },
    headers: {},
  } as unknown as NextApiRequest;

  const json = vi.fn();
  const status = vi.fn(() => ({ json }));
  const setHeader = vi.fn();
  const res = {
    status,
    json,
    setHeader,
  } as unknown as NextApiResponse;

  return { req, res, status, json };
}

describe('GET /api/user session token error handling', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  it('returns 401 when refresh token has a bad signature (JsonWebTokenError)', async () => {
    const err = new Error('invalid signature');
    err.name = 'JsonWebTokenError';
    verifyTokenMock.mockRejectedValueOnce(err);

    const { req, res, status, json } = createMockReqRes('bad-sig-token');
    await handler(req, res);

    expect(status).toHaveBeenCalledWith(401);
    expect(json).toHaveBeenCalledWith({
      success: false,
      message: 'Unauthorized: Invalid token',
    });
  });

  it('returns 401 when refresh token is not active yet (NotBeforeError)', async () => {
    const err = new Error('jwt not active');
    err.name = 'NotBeforeError';
    verifyTokenMock.mockRejectedValueOnce(err);

    const { req, res, status, json } = createMockReqRes('nbf-token');
    await handler(req, res);

    expect(status).toHaveBeenCalledWith(401);
    expect(json).toHaveBeenCalledWith({
      success: false,
      message: 'Unauthorized: Invalid token',
    });
  });

  it('returns 500 on an unrelated database error', async () => {
    verifyTokenMock.mockResolvedValueOnce({ userId: 'user-1' });
    findUniqueMock.mockRejectedValueOnce(new Error('Database connection lost'));

    const { req, res, status, json } = createMockReqRes('valid-token');
    await handler(req, res);

    expect(status).toHaveBeenCalledWith(500);
    expect(json).toHaveBeenCalledWith({
      success: false,
      message: 'Database connection lost',
    });
  });
});
