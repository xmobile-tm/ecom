const PENDING_CHAT_TEXT_TTL_MS = 5 * 60 * 1000;

interface PendingEntry {
  text: string;
  userId: string;
  createdAt: number;
}

let pending: PendingEntry | null = null;
const listeners = new Set<() => void>();

export function setPendingChatText(text: string, userId: string): void {
  pending = { text, userId, createdAt: Date.now() };
  listeners.forEach((listener) => listener());
}

export function takePendingChatText(userId: string): string | null {
  if (pending === null) return null;
  const entry = pending;
  pending = null;
  if (entry.userId !== userId) return null;
  if (Date.now() - entry.createdAt > PENDING_CHAT_TEXT_TTL_MS) return null;
  return entry.text;
}

export function subscribePendingChatText(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
