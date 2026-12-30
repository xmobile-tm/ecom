import { createHmac, timingSafeEqual } from 'crypto';
import type { IncomingMessage } from 'http';

const HEADER = 'x-internal-auth';

// Derived from a secret the web app, batch runner and chat server all have,
// so the chat server's HTTP routes answer only our own processes.
function internalKey(): string | null {
  const secret = process.env.ACCESS_TOKEN_SECRET;
  return secret
    ? createHmac('sha256', secret).update('ws-internal-http').digest('hex')
    : null;
}

export function internalAuthHeaders(): Record<string, string> {
  const key = internalKey();
  return key ? { [HEADER]: key } : {};
}

export function isInternalRequest(req: IncomingMessage): boolean {
  const key = internalKey();
  const given = req.headers[HEADER];
  if (!key || typeof given !== 'string') return false;
  const a = Buffer.from(given);
  const b = Buffer.from(key);
  return a.length === b.length && timingSafeEqual(a, b);
}
