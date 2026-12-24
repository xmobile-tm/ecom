import type { ChatOrderRef } from '@/pages/lib/types';

let pending: { sessionId: string; order: ChatOrderRef } | null = null;

export function setPendingChatOrder(
  sessionId: string,
  order: ChatOrderRef,
): void {
  pending = { sessionId, order };
}

export function takePendingChatOrder(sessionId: string): ChatOrderRef | null {
  if (!pending || pending.sessionId !== sessionId) {
    return null;
  }
  const { order } = pending;
  pending = null;
  return order;
}
