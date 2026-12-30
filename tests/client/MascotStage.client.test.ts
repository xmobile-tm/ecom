// @vitest-environment jsdom

import MascotStage from '@/pages/components/mascot/MascotStage';
import type { Brain } from '@/pages/lib/mascot/brain';
import { isMascotHidden, setMascotHidden } from '@/pages/lib/mascot/choice';
import { TALL, type Pose } from '@/pages/lib/mascot/pose';
import { STARTING_SETTINGS } from '@/pages/lib/mascot/settings';
import { Touch } from '@/pages/lib/mascot/touch';
import { Dialog } from '@mui/material';
import { act, createEvent, fireEvent, screen } from '@testing-library/react';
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
/** Stays where he lands, for looking at him closely. */
const patient = { ...settings, restMin: 60, restMax: 120 };

const stage = (dialog = false, used = settings) =>
  createElement(
    Fragment,
    null,
    createElement('input', { 'aria-label': 'search' }),
    createElement(MascotStage, { settings: used }),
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

const area = () => screen.getByTestId('mascot-touch');
const hideButton = () => screen.queryByRole('button', { name: 'Hide Max' });

type Finger = Partial<PointerEventInit> & { ms?: number };

/** Any finger event on him; `ms` is its time stamp. */
const finger = (
  type: 'Down' | 'Move' | 'Up' | 'Cancel',
  { ms = performance.now(), ...where }: Finger = {},
) => {
  const event = createEvent[`pointer${type}`](area(), {
    pointerId: 1,
    isPrimary: true,
    clientX: 500,
    clientY: 700,
    ...where,
  });
  Object.defineProperty(event, 'timeStamp', { value: ms });
  fireEvent(area(), event);
};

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

const start = async (used = settings) => {
  const view = renderWithProviders(stage(false, used));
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
    // jsdom has none.
    HTMLElement.prototype.setPointerCapture = vi.fn();
    setMascotHidden(false);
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

  it('goes behind the app bar, also when it moves', async () => {
    const bar = document.createElement('div');
    bar.setAttribute('data-mascot-ceiling', '');
    let bottom = 150;
    bar.getBoundingClientRect = () => new DOMRect(0, 0, 1000, bottom);
    document.body.append(bar);
    await start();
    expect(layer().style.clipPath).toBe('inset(150px 0 0)');
    bottom = 70;
    fireEvent.scroll(window);
    await wait(50);
    expect(layer().style.clipPath).toBe('inset(70px 0 0)');
    bar.remove();
  });

  it('does not appear when his picture fails to load', async () => {
    loadMax.mockRejectedValue(new Error('offline'));
    await start();
    expect(draw).not.toHaveBeenCalled();
  });

  it('tries his picture again on the next page', async () => {
    loadMax.mockRejectedValueOnce(new Error('offline'));
    await start();
    expect(draw).not.toHaveBeenCalled();
    await act(() => mockRouter.push('/cart'));
    await wait(2500);
    expect(loadMax).toHaveBeenCalledTimes(2);
    expect(body().on?.id).toBe('floor');
  });

  it('is not cut off by an app bar that was there before he started over', async () => {
    const bar = document.createElement('div');
    bar.setAttribute('data-mascot-ceiling', '');
    bar.getBoundingClientRect = () => new DOMRect(0, 0, 1000, 150);
    document.body.append(bar);
    const view = await start();
    expect(layer().style.clipPath).toBe('inset(150px 0 0)');
    bar.remove();
    view.rerender(stage(false, { ...settings }));
    await wait(2500);
    expect(painters).toHaveBeenCalledTimes(2);
    expect(layer().style.clipPath).toBe('');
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

  it('comes in and sleeps beside a list that scrolls by itself all the time', async () => {
    renderWithProviders(stage());
    const list = setInterval(
      () => fireEvent.scroll(screen.getByLabelText('search')),
      50,
    );
    await wait(2500);
    expect(area()).toBeVisible();
    await wait(9000);
    expect(await framesIn(1000)).toBe(0);
    clearInterval(list);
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

  it('keeps going while the mouse moves, and wakes when it does', async () => {
    await start();
    for (let i = 0; i < 10; i += 1) {
      fireEvent.pointerMove(document.body);
      // eslint-disable-next-line no-await-in-loop
      await wait(4000);
    }
    expect(await framesIn(500)).toBeGreaterThan(20);
    await wait(40_000);
    expect(await framesIn(5000)).toBe(0);
    fireEvent.pointerMove(document.body);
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

  it('makes way for a marked cover deep in the page and comes back', async () => {
    const { container } = await start();
    const cover = document.createElement('div');
    cover.setAttribute('data-mascot-cover', '');
    container.firstElementChild!.append(cover);
    await wait(100);
    expect(layer()).not.toBeVisible();
    expect(await framesIn(1000)).toBe(0);
    cover.remove();
    await wait(100);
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

  describe('touching him', () => {
    it('takes touches on his body only, and none while he is away', async () => {
      const { rerender } = renderWithProviders(stage(false, patient));
      expect(area()).not.toBeVisible();
      await wait(2500);
      expect(area()).toBeVisible();
      expect(area()).toHaveStyle({
        pointerEvents: 'auto',
        touchAction: 'none',
        width: `${0.64 * 110}px`,
      });
      expect(parseFloat(area().style.height)).toBeCloseTo(110);
      const [x, y] = area()
        .style.transform.match(/-?[\d.]+/g)!
        .map(Number);
      expect(x).toBeCloseTo(body().x - 0.32 * 110);
      expect(y).toBeCloseTo(body().y - 110);
      rerender(stage(true, patient));
      await wait(100);
      expect(area()).not.toBeVisible();
      rerender(stage(false, patient));
      await wait(1000);
      expect(area()).toBeVisible();
      await act(() => mockRouter.push('/cart'));
      await wait(50);
      expect(area()).not.toBeVisible();
    });

    it('takes no touches below the edge he sits on', () => {
      const element = document.createElement('div');
      const world = { size: 100, width: 1000, ceiling: 0, floor: { top: 700 } };
      const sitting = { x: 500, y: 400, state: 'sit', free: true, world };
      const touch = new Touch(element, document.createElement('button'), {
        body: sitting,
      } as unknown as Brain);
      touch.place({ down: 0.3 * TALL } as Pose);
      expect(element.style.transform).toBe('translate(468px, 330px)');
      expect(element.style.height).toBe('70px');
      touch.stop();
    });

    it('keeps the browser from clicking, selecting and opening menus', async () => {
      await start();
      expect(fireEvent.touchStart(area())).toBe(false);
      expect(fireEvent.mouseDown(area())).toBe(false);
      expect(fireEvent.contextMenu(area())).toBe(false);
      expect(fireEvent.touchStart(document.body)).toBe(true);
    });

    it('hops away on a tap, and frees what he covered at once', async () => {
      const { rerender } = await start();
      rerender(stage(false, patient));
      await wait(2500);
      finger('Down');
      // A finger is never quite still.
      finger('Move', { clientX: 504 });
      expect(body().state).not.toBe('dragged');
      finger('Up');
      expect(area()).not.toBeVisible();
      // He turns and crouches first.
      await wait(450);
      expect(body().state).toBe('air');
      expect(area()).not.toBeVisible();
      await wait(2500);
      expect(area()).toBeVisible();
      expect(hideButton()).toBeNull();
    });

    it('stays out of the way when he is tapped while still landing', async () => {
      await start();
      finger('Down');
      finger('Move', { clientY: 400 });
      finger('Up', { ms: performance.now() + 500 });
      while (body().state !== 'land') {
        // eslint-disable-next-line no-await-in-loop
        await wait(16);
      }
      finger('Down');
      await wait(50);
      finger('Up');
      await wait(50);
      expect(body().state).toBe('land');
      expect(area()).not.toBeVisible();
      await wait(4000);
      expect(area()).toBeVisible();
    });

    it('is dragged and thrown with the speed of the finger', async () => {
      await start();
      finger('Down', { ms: 1000 });
      finger('Move', { clientX: 510, clientY: 690, ms: 1020 });
      expect(body().state).toBe('dragged');
      finger('Move', { clientX: 530, clientY: 400, ms: 1500 });
      await wait(1000);
      expect(body().x).toBeCloseTo(530, 0);
      expect(hideButton()).toBeNull();
      finger('Move', { clientX: 540, clientY: 400, ms: 2500 });
      finger('Move', { clientX: 560, clientY: 400, ms: 2540 });
      finger('Up', { clientX: 560, clientY: 400, ms: 2540 });
      expect(body().state).toBe('air');
      expect(body().vx).toBeCloseTo(500);
      await wait(2000);
      expect(body().on).not.toBeNull();
    });

    it('listens to the first finger only', async () => {
      await start();
      finger('Down', { pointerId: 2, isPrimary: false });
      await wait(700);
      expect(hideButton()).toBeNull();
      finger('Down');
      finger('Move', { clientY: 500 });
      finger('Down', { pointerId: 2, isPrimary: false });
      finger('Move', { pointerId: 2, clientX: 100, clientY: 100 });
      finger('Up', { pointerId: 2, isPrimary: false });
      await wait(500);
      expect(body().state).toBe('dragged');
      expect(body().x).toBeCloseTo(500, 0);
      finger('Up');
      expect(body().state).toBe('air');
    });

    it('ignores the other mouse buttons', async () => {
      await start();
      finger('Down', { button: 2 });
      finger('Move', { clientY: 500 });
      expect(body().state).not.toBe('dragged');
    });

    it('falls when the browser takes the finger away, and that is no tap', async () => {
      await start();
      finger('Down');
      finger('Cancel');
      await wait(300);
      expect(body().on?.id).toBe('floor');
      expect(area()).toBeVisible();
      finger('Down');
      finger('Move', { clientY: 400 });
      fireEvent.lostPointerCapture(area(), { pointerId: 1 });
      expect(body().state).toBe('air');
    });

    it('is let go when a dialog opens over him', async () => {
      const { rerender } = await start();
      finger('Down');
      finger('Move', { clientY: 400 });
      rerender(stage(true));
      await wait(100);
      expect(body().state).toBe('air');
    });

    it('shows the "x" after a long press, which hides him for good', async () => {
      await start();
      finger('Down');
      await wait(500);
      expect(hideButton()).toBeNull();
      await wait(200);
      expect(hideButton()).toBeVisible();
      finger('Up');
      await wait(1000);
      // It was no tap: he is still there.
      expect(body().on?.id).toBe('floor');
      expect(area()).toBeVisible();
      expect(layer()).not.toContainElement(hideButton());
      expect(hideButton()).toHaveStyle({ width: '44px', height: '44px' });
      expect(isMascotHidden()).toBe(false);
      fireEvent.pointerDown(hideButton()!);
      fireEvent.click(hideButton()!);
      expect(isMascotHidden()).toBe(true);
      expect(localStorage.getItem('mascotHidden')).toBe('true');
    });

    it.each<[string, () => unknown]>([
      ['a touch elsewhere', () => fireEvent.pointerDown(document.body)],
      ['a scroll', () => fireEvent.scroll(window)],
      ['a page change', () => act(() => mockRouter.push('/sale'))],
      ['a few seconds', () => wait(5000)],
      [
        'a drag',
        () => {
          finger('Down');
          finger('Move', { clientY: 500 });
        },
      ],
    ])('takes the "x" away after %s', async (_, happens) => {
      await start();
      finger('Down');
      await wait(700);
      finger('Up');
      await wait(2000);
      expect(hideButton()).toBeVisible();
      await happens();
      expect(hideButton()).toBeNull();
      expect(isMascotHidden()).toBe(false);
    });

    it.each([2, 10])(
      'keeps the "x" for the set %i seconds',
      async (hideTime) => {
        await start({ ...settings, hideTime });
        finger('Down');
        await wait(700);
        finger('Up');
        await wait(hideTime * 1000 - 100);
        expect(hideButton()).toBeVisible();
        await wait(200);
        expect(hideButton()).toBeNull();
      },
    );

    it('is dragged when the finger moves after a long press', async () => {
      await start();
      finger('Down');
      await wait(700);
      finger('Move', { clientY: 500 });
      expect(hideButton()).toBeNull();
      expect(body().state).toBe('dragged');
    });
  });

  it('leaves nothing running when removed', async () => {
    const { unmount } = await start();
    finger('Down');
    unmount();
    expect(await framesIn(2000)).toBe(0);
    fireEvent.scroll(window);
    fireEvent.pointerDown(document.body);
    expect(await framesIn(2000)).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });
});
