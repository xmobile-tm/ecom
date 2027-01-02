import type { ResponseApi } from '@/pages/lib/types';

export function isObjectResponse(
  value: unknown,
): value is ResponseApi<unknown> {
  if (value == null || typeof value !== 'object') return false;
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.success === 'boolean' ||
    typeof candidate.message === 'string'
  );
}

/**
 * Matches server unauthorized JSON payloads from /api/user, authMiddleware,
 * and staff-gated routes (authMiddleware omits `success` and sends only `message`).
 */
export function isUnauthorizedResponse(res: unknown): boolean {
  if (res == null || typeof res !== 'object') return false;
  const candidate = res as ResponseApi<unknown>;
  if (candidate.success === true) return false;
  const msg = typeof candidate.message === 'string' ? candidate.message : '';
  return msg === 'Unauthorized' || msg.startsWith('Unauthorized:');
}
