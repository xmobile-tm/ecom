import { describe, expect, it } from 'vitest';

import {
  AT_BOTTOM_PX,
  LOAD_OLDER_PX,
  decideScroll,
} from '@/pages/lib/chatScroll';

describe('chatScroll constants', () => {
  it('exports the expected pixel thresholds', () => {
    expect(AT_BOTTOM_PX).toBe(80);
    expect(LOAD_OLDER_PX).toBe(120);
  });
});

describe('decideScroll', () => {
  it('jumps to bottom when initial messages load into an empty list', () => {
    expect(
      decideScroll(
        { count: 0 },
        { firstKey: 'm1', lastKey: 'm5', count: 5, lastIsMine: false },
        false,
      ),
    ).toBe('jump-bottom');
  });

  it('preserves scroll position when older messages are prepended', () => {
    expect(
      decideScroll(
        { firstKey: 'm10', lastKey: 'm20', count: 10 },
        { firstKey: 'm1', lastKey: 'm20', count: 20, lastIsMine: false },
        false,
      ),
    ).toBe('preserve');
  });

  it('smoothly scrolls to bottom when a new message arrives while at bottom', () => {
    expect(
      decideScroll(
        { firstKey: 'm1', lastKey: 'm5', count: 5 },
        { firstKey: 'm1', lastKey: 'm6', count: 6, lastIsMine: false },
        true,
      ),
    ).toBe('smooth-bottom');
  });

  it('smoothly scrolls to bottom when my own new message is appended while scrolled up', () => {
    expect(
      decideScroll(
        { firstKey: 'm1', lastKey: 'm5', count: 5 },
        { firstKey: 'm1', lastKey: 'm6', count: 6, lastIsMine: true },
        false,
      ),
    ).toBe('smooth-bottom');
  });

  it('shows the new-messages pill when another user appends a message while scrolled up', () => {
    expect(
      decideScroll(
        { firstKey: 'm1', lastKey: 'm5', count: 5 },
        { firstKey: 'm1', lastKey: 'm6', count: 6, lastIsMine: false },
        false,
      ),
    ).toBe('pill');
  });

  it('returns none when neither firstKey nor lastKey changed', () => {
    expect(
      decideScroll(
        { firstKey: 'm1', lastKey: 'm5', count: 5 },
        { firstKey: 'm1', lastKey: 'm5', count: 5, lastIsMine: false },
        true,
      ),
    ).toBe('none');
  });
});
