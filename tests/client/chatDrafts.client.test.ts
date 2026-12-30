// @vitest-environment jsdom

import {
  clearChatDrafts,
  getChatDraft,
  setChatDraft,
} from '@/pages/lib/chatDrafts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const STORAGE_KEY = 'chatDrafts';

describe('chatDrafts', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('stores and reads drafts per user and session', () => {
    setChatDraft('u1', 's1', 'hello ');
    setChatDraft('u1', 's2', 'second');

    expect(getChatDraft('u1', 's1')).toBe('hello ');
    expect(getChatDraft('u1', 's2')).toBe('second');
    expect(getChatDraft('u1', 's3')).toBe('');
    expect(JSON.parse(window.localStorage.getItem(STORAGE_KEY)!)).toEqual({
      userId: 'u1',
      drafts: { s1: 'hello ', s2: 'second' },
    });
  });

  it('returns empty string and no-ops when userId or sessionId is missing', () => {
    setChatDraft(undefined, 's1', 'text');
    setChatDraft('u1', undefined, 'text');
    expect(window.localStorage.getItem(STORAGE_KEY)).toBeNull();
    expect(getChatDraft(undefined, 's1')).toBe('');
    expect(getChatDraft('u1', undefined)).toBe('');
  });

  it('ignores another user data on read and overwrites it on write', () => {
    setChatDraft('u1', 's1', 'secret');
    expect(getChatDraft('u2', 's1')).toBe('');

    setChatDraft('u2', 's2', 'mine');
    expect(getChatDraft('u1', 's1')).toBe('');
    expect(getChatDraft('u2', 's2')).toBe('mine');
    expect(JSON.parse(window.localStorage.getItem(STORAGE_KEY)!)).toEqual({
      userId: 'u2',
      drafts: { s2: 'mine' },
    });
  });

  it('removes an entry on whitespace-only text and removes the key when empty', () => {
    setChatDraft('u1', 's1', 'one');
    setChatDraft('u1', 's2', 'two');

    setChatDraft('u1', 's1', '   \n\t ');
    expect(getChatDraft('u1', 's1')).toBe('');
    expect(getChatDraft('u1', 's2')).toBe('two');
    expect(window.localStorage.getItem(STORAGE_KEY)).not.toBeNull();

    setChatDraft('u1', 's2', '');
    expect(getChatDraft('u1', 's2')).toBe('');
    expect(window.localStorage.getItem(STORAGE_KEY)).toBeNull();
  });

  it('keeps only the 20 most recently written drafts', () => {
    for (let i = 1; i <= 20; i += 1) {
      setChatDraft('u1', `s-${i}`, `draft ${i}`);
    }
    // Refresh s-1 so s-2 becomes the oldest
    setChatDraft('u1', 's-1', 'updated 1');
    setChatDraft('u1', 's-21', 'draft 21');

    expect(getChatDraft('u1', 's-1')).toBe('updated 1');
    expect(getChatDraft('u1', 's-2')).toBe('');
    expect(getChatDraft('u1', 's-3')).toBe('draft 3');
    expect(getChatDraft('u1', 's-21')).toBe('draft 21');
    const stored = JSON.parse(window.localStorage.getItem(STORAGE_KEY)!);
    expect(Object.keys(stored.drafts)).toHaveLength(20);
  });

  it('clears all drafts via clearChatDrafts', () => {
    setChatDraft('u1', 's1', 'hello');
    clearChatDrafts();
    expect(window.localStorage.getItem(STORAGE_KEY)).toBeNull();
    expect(getChatDraft('u1', 's1')).toBe('');
  });

  it('handles broken JSON, wrong shapes, and prototype keys safely', () => {
    const brokenValues = [
      '{not-json',
      'null',
      '123',
      '[]',
      JSON.stringify({ userId: 42, drafts: { s1: 'hi' } }),
      JSON.stringify({ userId: 'u1', drafts: null }),
      JSON.stringify({ userId: 'u1', drafts: ['a'] }),
      JSON.stringify({ userId: 'u1', drafts: { s1: 99, s2: 'ok' } }),
    ];

    brokenValues.forEach((raw) => {
      window.localStorage.setItem(STORAGE_KEY, raw);
      expect(getChatDraft('u1', 's1')).toBe('');
    });

    // Valid sibling string survives non-string sibling in the last case
    expect(getChatDraft('u1', 's2')).toBe('ok');
    expect(getChatDraft('u1', 'toString')).toBe('');
    expect(getChatDraft('u1', 'constructor')).toBe('');

    // Writing over broken JSON succeeds
    window.localStorage.setItem(STORAGE_KEY, '{not-json');
    setChatDraft('u1', 's1', 'recovered');
    expect(getChatDraft('u1', 's1')).toBe('recovered');
  });

  it('does not throw when localStorage throws', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('denied');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota');
    });
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
      throw new Error('denied');
    });

    expect(getChatDraft('u1', 's1')).toBe('');
    expect(() => setChatDraft('u1', 's1', 'hi')).not.toThrow();
    expect(() => setChatDraft('u1', 's1', '   ')).not.toThrow();
    expect(() => clearChatDrafts()).not.toThrow();
  });

  it('does not throw on the server when window is undefined', () => {
    vi.stubGlobal('window', undefined);

    expect(getChatDraft('u1', 's1')).toBe('');
    expect(() => setChatDraft('u1', 's1', 'hi')).not.toThrow();
    expect(() => clearChatDrafts()).not.toThrow();
  });
});
