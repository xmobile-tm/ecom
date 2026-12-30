// @vitest-environment jsdom

import MascotStage from '@/pages/components/mascot/MascotStage';
import type { Pose } from '@/pages/lib/mascot/pose';
import { STARTING_SETTINGS } from '@/pages/lib/mascot/settings';
import { Dialog } from '@mui/material';
import { act, fireEvent, screen } from '@testing-library/react';
import mockRouter from 'next-router-mock';
import { createElement, Fragment } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from './helpers/renderWithProviders';

const { loadMax, draw, painters } = vi.hoisted(() => ({
  loadMax: vi.fn(),
  draw: vi.fn(),
  painters: vi.fn(),
}));

// jsdom has no canvas; his movement is real.
vi.mock('@/pages/components/mascot/drawMax', () => ({
  loadMax,
  MaxPainter: class {
    draw = draw;

    constructor(...args: unknown[]) {
      painters(...args);
    }
  },
}));

const settings = { ...STARTING_SETTINGS, sleepAfter: 5 };

const stage = (dialog = false) =>
  createElement(
    Fragment,
    null,
    createElement('input', { 'aria-label': 'search' }),
    createElement(MascotStage, { settings }),
    // eslint-disable-next-line react/no-children-prop
    createElement(Dialog, { open: dialog, children: 'filters' }),
  );

const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

/** How many frames are drawn in this time. */
const framesIn = async (ms: number) => {
  draw.mockClear();
  await wait(ms);
  return draw.mock.calls.length;
};

const body = () => (draw.mock.lastCall![0] as Pose).body;
const layer = () => screen.getByTestId('mascot');

const setTouchScreen = (touch: boolean) =>
  vi.spyOn(window, 'matchMedia').mockImplementation(
    (media: string) =>
      ({
        matches: touch && media.includes('coarse'),
        media,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      }) as unknown as MediaQueryList,
  );

const setTabHidden = (hidden: boolean) => {
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(hidden);
  fireEvent(document, new Event('visibilitychange'));
};

const start = async () => {
  const view = renderWithProviders(stage());
  // Drops in and lands on the floor.
  await wait(2500);
  return view;
};

describe('MascotStage', () => {
  beforeEach(() => {
    vi.useFakeTimers({
      toFake: [
        'setTimeout',
        'clearTimeout',
        'setInterval',
        'clearInterval',
        'requestAnimationFrame',
        'cancelAnimationFrame',
        'performance',
        'Date',
      ],
    });
    vi.stubGlobal('IntersectionObserver', function Screen() {
      return { observe: vi.fn(), unobserve: vi.fn(), disconnect: vi.fn() };
    });
    vi.stubGlobal('scrollY', 0);
    vi.stubGlobal('devicePixelRatio', 2);
    vi.spyOn(document.documentElement, 'clientWidth', 'get').mockReturnValue(
      1000,
    );
    setTouchScreen(false);
    loadMax.mockClear().mockResolvedValue({});
    draw.mockClear();
    painters.mockClear();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('drops in and lands, in a layer that takes no touches', async () => {
    await start();
    expect(body().on?.id).toBe('floor');
    expect(body().y).toBe(window.innerHeight);
    expect(layer()).toHaveStyle({
      position: 'fixed',
      pointerEvents: 'none',
      zIndex: 1050,
    });
    expect(layer()).toHaveAttribute('aria-hidden', 'true');
  });

  it('does not appear when his picture fails to load', async () => {
    loadMax.mockRejectedValue(new Error('offline'));
    await start();
    expect(draw).not.toHaveBeenCalled();
  });

  it('comes back in on a new page without starting over', async () => {
    await start();
    const before = body();
    await act(() => mockRouter.push('/cart'));
    await wait(50);
    expect(body().state).toBe('away');
    await wait(2500);
    expect(body()).toBe(before);
    expect(body().on?.id).toBe('floor');
    expect(painters).toHaveBeenCalledTimes(1);
    expect(loadMax).toHaveBeenCalledTimes(1);
  });

  it('stays on his feet in a normal scroll, but not when the page jumps', async () => {
    await start();
    vi.stubGlobal('scrollY', 200);
    fireEvent.scroll(window);
    await wait(50);
    expect(body().on?.id).toBe('floor');
    vi.stubGlobal('scrollY', 5000);
    fireEvent.scroll(window);
    await wait(50);
    expect(body().state).toBe('away');
  });

  it('sleeps when nothing happens, and wakes on touch and scroll', async () => {
    await start();
    expect(await framesIn(500)).toBeGreaterThan(20);
    await wait(40_000);
    expect(await framesIn(5000)).toBe(0);
    fireEvent.pointerDown(document.body);
    expect(await framesIn(500)).toBeGreaterThan(20);
    await wait(40_000);
    expect(await framesIn(5000)).toBe(0);
    fireEvent.scroll(window);
    expect(await framesIn(500)).toBeGreaterThan(20);
  });

  it('wakes when the floor moves under him', async () => {
    await start();
    await wait(40_000);
    expect(await framesIn(3000)).toBe(0);
    vi.stubGlobal('innerHeight', 600);
    expect(await framesIn(2000)).toBeGreaterThan(20);
    expect(body().y).toBe(600);
  });

  it('stops while the tab is hidden', async () => {
    await start();
    setTabHidden(true);
    expect(await framesIn(5000)).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
    setTabHidden(false);
    expect(await framesIn(500)).toBeGreaterThan(20);
  });

  it('makes way for a dialog and comes back', async () => {
    const { rerender } = await start();
    rerender(stage(true));
    await wait(500);
    expect(layer()).not.toBeVisible();
    expect(await framesIn(1000)).toBe(0);
    rerender(stage(false));
    // Until the dialog has faded out.
    await wait(1000);
    expect(layer()).toBeVisible();
    expect(await framesIn(500)).toBeGreaterThan(20);
  });

  it('makes way for the keyboard of a phone and comes back', async () => {
    setTouchScreen(true);
    await start();
    act(() => screen.getByLabelText('search').focus());
    expect(layer()).not.toBeVisible();
    expect(await framesIn(1000)).toBe(0);
    act(() => screen.getByLabelText('search').blur());
    await wait(200);
    expect(layer()).toBeVisible();
    expect(await framesIn(500)).toBeGreaterThan(20);
  });

  it('stays when a field is focused on a computer', async () => {
    await start();
    act(() => screen.getByLabelText('search').focus());
    expect(layer()).toBeVisible();
  });

  it('makes way when something covers much of the screen from below', async () => {
    const view = Object.assign(new EventTarget(), { height: 768, scale: 1 });
    vi.stubGlobal('visualViewport', view);
    await start();
    expect(layer()).toBeVisible();
    view.height = 400;
    view.dispatchEvent(new Event('resize'));
    expect(layer()).not.toBeVisible();
    view.height = 768;
    view.dispatchEvent(new Event('resize'));
    expect(layer()).toBeVisible();
  });

  it('draws sharply again when the pixel ratio changes', async () => {
    await start();
    vi.stubGlobal('devicePixelRatio', 3);
    fireEvent(window, new Event('resize'));
    await wait(100);
    expect(painters).toHaveBeenCalledTimes(2);
    expect(painters.mock.lastCall!.slice(2)).toEqual([110, 3]);
  });

  it('leaves nothing running when removed', async () => {
    const { unmount } = await start();
    unmount();
    expect(await framesIn(2000)).toBe(0);
    fireEvent.scroll(window);
    fireEvent.pointerDown(document.body);
    expect(await framesIn(2000)).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });
});
