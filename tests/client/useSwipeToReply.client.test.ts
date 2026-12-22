// @vitest-environment jsdom

import {
  SWIPE_EDGE_PX,
  SWIPE_MAX_PX,
  SWIPE_SLOP_PX,
  SWIPE_TRIGGER_PX,
  useSwipeToReply,
} from '@/pages/lib/hooks/useSwipeToReply';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

interface HarnessProps {
  enabled?: boolean;
  onReply: () => void;
  onChildClick?: () => void;
}

function SwipeHarness({ enabled = true, onReply, onChildClick }: HarnessProps) {
  const { rowRef, contentRef, iconRef, handlers } = useSwipeToReply({
    enabled,
    onReply,
  });

  return createElement(
    'div',
    { ref: rowRef, 'data-testid': 'row', ...handlers },
    createElement('div', { ref: iconRef, 'data-testid': 'icon' }),
    createElement(
      'div',
      { ref: contentRef, 'data-testid': 'content' },
      createElement(
        'button',
        { type: 'button', onClick: onChildClick },
        'Child action',
      ),
    ),
  );
}

const touch = (clientX: number, clientY = 100, identifier = 1) => ({
  clientX,
  clientY,
  identifier,
});

describe('useSwipeToReply', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('triggers onReply once when swiped right past trigger, applies resistance and clamps to SWIPE_MAX_PX, then animates back and clears styles', () => {
    vi.useFakeTimers();
    const vibrate = vi.fn();
    Object.defineProperty(navigator, 'vibrate', {
      value: vibrate,
      configurable: true,
      writable: true,
    });

    const onReply = vi.fn();
    render(createElement(SwipeHarness, { onReply }));

    const row = screen.getByTestId('row');
    const content = screen.getByTestId('content');
    const icon = screen.getByTestId('icon');

    const startX = 100;
    fireEvent.touchStart(row, { touches: [touch(startX)] });
    // Move past trigger (10 + 56 = 66)
    fireEvent.touchMove(row, {
      touches: [touch(startX + SWIPE_SLOP_PX + SWIPE_TRIGGER_PX)],
    });
    expect(content.style.transform).toBe(`translateX(${SWIPE_TRIGGER_PX}px)`);
    expect(Number(icon.style.opacity)).toBe(1);
    expect(vibrate).toHaveBeenCalledTimes(1);
    expect(vibrate).toHaveBeenCalledWith(10);

    // Move far right: resisted and clamped to SWIPE_MAX_PX, no second vibrate
    fireEvent.touchMove(row, { touches: [touch(startX + 400)] });
    expect(content.style.transform).toBe(`translateX(${SWIPE_MAX_PX}px)`);
    expect(vibrate).toHaveBeenCalledTimes(1);

    fireEvent.touchEnd(row, { touches: [] });
    expect(onReply).toHaveBeenCalledTimes(1);
    expect(content.style.transition).toContain('180ms');
    expect(content.style.transform).toBe('translateX(0px)');

    act(() => {
      vi.advanceTimersByTime(180);
    });
    expect(content.style.transition).toBe('');
    expect(content.style.transform).toBe('');
    expect(icon.style.opacity).toBe('');
    expect(icon.style.transform).toBe('');
  });

  it('does not reply on short swipe, left swipe, vertical scroll, edge starts, two fingers, text selection, touchcancel, or drag-back', () => {
    const onReply = vi.fn();
    render(createElement(SwipeHarness, { onReply }));
    const row = screen.getByTestId('row');
    const content = screen.getByTestId('content');

    // 1. Short swipe (below trigger)
    fireEvent.touchStart(row, { touches: [touch(100)] });
    fireEvent.touchMove(row, {
      touches: [touch(100 + SWIPE_SLOP_PX + SWIPE_TRIGGER_PX - 10)],
    });
    fireEvent.touchEnd(row, { touches: [] });

    // 2. Left swipe then right
    fireEvent.touchStart(row, { touches: [touch(200)] });
    fireEvent.touchMove(row, { touches: [touch(200 - SWIPE_SLOP_PX - 5)] });
    fireEvent.touchMove(row, { touches: [touch(400)] });
    fireEvent.touchEnd(row, { touches: [] });

    // 3. Vertical scroll dominates then right
    fireEvent.touchStart(row, { touches: [touch(100, 100)] });
    fireEvent.touchMove(row, { touches: [touch(105, 130)] });
    fireEvent.touchMove(row, { touches: [touch(250, 130)] });
    fireEvent.touchEnd(row, { touches: [] });

    // 4. Left viewport edge start
    fireEvent.touchStart(row, { touches: [touch(SWIPE_EDGE_PX - 4)] });
    fireEvent.touchMove(row, { touches: [touch(200)] });
    fireEvent.touchEnd(row, { touches: [] });

    // 5. Right viewport edge start
    fireEvent.touchStart(row, {
      touches: [touch(window.innerWidth - SWIPE_EDGE_PX + 4)],
    });
    fireEvent.touchMove(row, { touches: [touch(window.innerWidth + 100)] });
    fireEvent.touchEnd(row, { touches: [] });

    // 6. Two fingers from start
    fireEvent.touchStart(row, {
      touches: [touch(100, 100, 1), touch(120, 100, 2)],
    });
    fireEvent.touchMove(row, {
      touches: [touch(250, 100, 1), touch(270, 100, 2)],
    });
    fireEvent.touchEnd(row, { touches: [] });

    // 7. Second finger mid-drag cancels
    fireEvent.touchStart(row, { touches: [touch(100, 100, 1)] });
    fireEvent.touchMove(row, { touches: [touch(200, 100, 1)] });
    fireEvent.touchStart(row, {
      touches: [touch(200, 100, 1), touch(220, 100, 2)],
    });
    fireEvent.touchEnd(row, { touches: [] });

    // 8. touchcancel never replies
    fireEvent.touchStart(row, { touches: [touch(100)] });
    fireEvent.touchMove(row, { touches: [touch(200)] });
    fireEvent.touchCancel(row, { touches: [] });

    // 9. Drag past trigger then back under trigger disarms
    fireEvent.touchStart(row, { touches: [touch(100)] });
    fireEvent.touchMove(row, { touches: [touch(200)] });
    fireEvent.touchMove(row, { touches: [touch(120)] });
    fireEvent.touchEnd(row, { touches: [] });

    // 10. Active text selection ignores swipe
    vi.spyOn(window, 'getSelection').mockReturnValue({
      isCollapsed: false,
      toString: () => 'selected text',
    } as Selection);
    fireEvent.touchStart(row, { touches: [touch(100)] });
    fireEvent.touchMove(row, { touches: [touch(250)] });
    fireEvent.touchEnd(row, { touches: [] });
    expect(content.style.transform).not.toBe(`translateX(${SWIPE_MAX_PX}px)`);

    expect(onReply).not.toHaveBeenCalled();
  });

  it('swallows the single click after a horizontal swipe and allows the next genuine tap', () => {
    const onReply = vi.fn();
    const onChildClick = vi.fn();
    render(createElement(SwipeHarness, { onReply, onChildClick }));

    const row = screen.getByTestId('row');
    const childBtn = screen.getByRole('button', { name: 'Child action' });

    // Horizontal swipe
    fireEvent.touchStart(row, { touches: [touch(100)] });
    fireEvent.touchMove(row, { touches: [touch(180)] });
    fireEvent.touchEnd(row, { touches: [] });
    expect(onReply).toHaveBeenCalledTimes(1);

    // Immediate synthetic click is swallowed
    fireEvent.click(childBtn);
    expect(onChildClick).not.toHaveBeenCalled();

    // Next genuine tap works
    fireEvent.touchStart(row, { touches: [touch(100)] });
    fireEvent.touchEnd(row, { touches: [] });
    fireEvent.click(childBtn);
    expect(onChildClick).toHaveBeenCalledTimes(1);
  });

  it('skips return animation when prefers-reduced-motion is enabled', () => {
    vi.spyOn(window, 'matchMedia').mockImplementation(
      (query: string) =>
        ({
          matches: query === '(prefers-reduced-motion: reduce)',
          media: query,
          onchange: null,
          addListener: vi.fn(),
          removeListener: vi.fn(),
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
          dispatchEvent: vi.fn(),
        }) as MediaQueryList,
    );

    const onReply = vi.fn();
    render(createElement(SwipeHarness, { onReply }));
    const row = screen.getByTestId('row');
    const content = screen.getByTestId('content');

    fireEvent.touchStart(row, { touches: [touch(100)] });
    fireEvent.touchMove(row, { touches: [touch(180)] });
    fireEvent.touchEnd(row, { touches: [] });

    expect(onReply).toHaveBeenCalledTimes(1);
    expect(content.style.transition).toBe('');
    expect(content.style.transform).toBe('');
  });

  it('handles missing or throwing navigator.vibrate without error', () => {
    const onReply = vi.fn();
    Object.defineProperty(navigator, 'vibrate', {
      value: undefined,
      configurable: true,
      writable: true,
    });

    const { rerender } = render(createElement(SwipeHarness, { onReply }));
    const row = screen.getByTestId('row');

    fireEvent.touchStart(row, { touches: [touch(100)] });
    fireEvent.touchMove(row, { touches: [touch(180)] });
    fireEvent.touchEnd(row, { touches: [] });
    expect(onReply).toHaveBeenCalledTimes(1);

    Object.defineProperty(navigator, 'vibrate', {
      value: () => {
        throw new Error('blocked');
      },
      configurable: true,
      writable: true,
    });
    rerender(createElement(SwipeHarness, { onReply }));

    fireEvent.touchStart(row, { touches: [touch(100)] });
    fireEvent.touchMove(row, { touches: [touch(180)] });
    fireEvent.touchEnd(row, { touches: [] });
    expect(onReply).toHaveBeenCalledTimes(2);
  });

  it('cleans up cleanly if unmounted mid-swipe or during return animation', () => {
    vi.useFakeTimers();
    const onReply = vi.fn();
    const { unmount } = render(createElement(SwipeHarness, { onReply }));
    const row = screen.getByTestId('row');

    fireEvent.touchStart(row, { touches: [touch(100)] });
    fireEvent.touchMove(row, { touches: [touch(180)] });

    expect(() => unmount()).not.toThrow();
    expect(() => {
      act(() => {
        vi.advanceTimersByTime(1000);
      });
    }).not.toThrow();
    expect(onReply).not.toHaveBeenCalled();
  });
});
