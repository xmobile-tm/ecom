const STORAGE_KEY = 'chatDrafts';
const MAX_DRAFTS = 20;

interface DraftStore {
  userId: string;
  drafts: Record<string, string>;
}

const getStorage = (): Storage | null => {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
};

const readStore = (storage: Storage): DraftStore | null => {
  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (
      typeof parsed !== 'object' ||
      parsed === null ||
      Array.isArray(parsed)
    ) {
      return null;
    }
    const { userId, drafts } = parsed as Record<string, unknown>;
    if (
      typeof userId !== 'string' ||
      typeof drafts !== 'object' ||
      drafts === null ||
      Array.isArray(drafts)
    ) {
      return null;
    }
    const clean: Record<string, string> = {};
    Object.entries(drafts as Record<string, unknown>).forEach(([key, val]) => {
      if (typeof val === 'string') {
        clean[key] = val;
      }
    });
    return { userId, drafts: clean };
  } catch {
    return null;
  }
};

export function getChatDraft(
  userId: string | undefined,
  sessionId: string | undefined,
): string {
  if (!userId || !sessionId) return '';
  const storage = getStorage();
  if (!storage) return '';
  const store = readStore(storage);
  if (!store || store.userId !== userId) return '';
  return Object.prototype.hasOwnProperty.call(store.drafts, sessionId)
    ? store.drafts[sessionId]
    : '';
}

export function setChatDraft(
  userId: string | undefined,
  sessionId: string | undefined,
  text: string,
): void {
  if (!userId || !sessionId) return;
  const storage = getStorage();
  if (!storage) return;

  const existing = readStore(storage);
  const drafts: Record<string, string> =
    existing && existing.userId === userId ? { ...existing.drafts } : {};

  delete drafts[sessionId];
  if (text.trim().length > 0) {
    drafts[sessionId] = text;
    const keys = Object.keys(drafts);
    if (keys.length > MAX_DRAFTS) {
      keys.slice(0, keys.length - MAX_DRAFTS).forEach((key) => {
        delete drafts[key];
      });
    }
  }

  try {
    if (Object.keys(drafts).length === 0) {
      storage.removeItem(STORAGE_KEY);
    } else {
      storage.setItem(STORAGE_KEY, JSON.stringify({ userId, drafts }));
    }
  } catch {
    // Storage full or blocked
  }
}

export function clearChatDrafts(): void {
  const storage = getStorage();
  if (!storage) return;
  try {
    storage.removeItem(STORAGE_KEY);
  } catch {
    // Storage blocked
  }
}
