import { AUTH_REFRESH_COOKIE_NAME } from '@/pages/lib/constants';
import { getCookie } from '@/pages/lib/utils';

/**
 * Decodes the refresh JWT cookie's payload without verifying the signature.
 * Used only to avoid showing one person's cached sheet to another person.
 */
export function cookieUserId(): string | null {
  try {
    const token = getCookie(AUTH_REFRESH_COOKIE_NAME);
    if (!token) return null;
    const parts = token.split('.');
    if (parts.length !== 3 || !parts[1]) return null;
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const pad = base64.length % 4;
    const padded = pad === 0 ? base64 : base64 + '='.repeat(4 - pad);
    const binary = atob(padded);
    const bytes = Uint8Array.from(binary, (ch) => ch.charCodeAt(0));
    const json =
      typeof TextDecoder !== 'undefined'
        ? new TextDecoder().decode(bytes)
        : binary;
    const payload = JSON.parse(json) as unknown;
    if (
      payload != null &&
      typeof payload === 'object' &&
      typeof (payload as { userId?: unknown }).userId === 'string' &&
      (payload as { userId: string }).userId.length > 0
    ) {
      return (payload as { userId: string }).userId;
    }
    return null;
  } catch {
    return null;
  }
}
