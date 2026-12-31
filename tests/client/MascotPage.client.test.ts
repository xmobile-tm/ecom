// @vitest-environment jsdom

import { Page } from '@/pages/lib/mascot/page';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

class FakeScreen {
  watched = new Set<Element>();

  private readonly tell: IntersectionObserverCallback;

  constructor(tell: IntersectionObserverCallback) {
    this.tell = tell;
    // eslint-disable-next-line no-use-before-define
    screens.push(this);
  }

  observe = (element: Element) => this.watched.add(element);

  unobserve = (element: Element) => this.watched.delete(element);

  disconnect = () => this.watched.clear();

  /** What the browser would say. */
  report(target: Element, isIntersecting: boolean) {
    this.tell(
      [{ target, isIntersecting } as unknown as IntersectionObserverEntry],
      this as unknown as IntersectionObserver,
    );
  }
}

/** Every stubbed observer, newest last. */
let screens: FakeScreen[] = [];

type Box = [left: number, top: number, width: number, height: number];

const rect = (...[left, top, width, height]: Box) =>
  ({
    left,
    top,
    width,
    height,
    right: left + width,
    bottom: top + height,
  }) as DOMRect;

function mark(name: string, box: Box) {
  const element = document.createElement('div');
  element.setAttribute(`data-mascot-${name}`, 'true');
  element.getBoundingClientRect = vi.fn(() => rect(...box));
  return element;
}

const add = (name: string, box: Box) =>
  document.body.appendChild(mark(name, box));

/** Long enough for the throttle. MutationObservers answer in between. */
const wait = () => vi.advanceTimersByTimeAsync(300);

describe('Page', () => {
  let page: Page;
  const changed = vi.fn();
  const start = () => {
    page = new Page(changed);
    return page;
  };
  const tops = () => page.measure().surfaces.map(({ top }) => top);

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    vi.stubGlobal('IntersectionObserver', FakeScreen);
    vi.stubGlobal('innerHeight', 800);
    vi.spyOn(document.documentElement, 'clientWidth', 'get').mockReturnValue(
      360,
    );
    screens = [];
    changed.mockClear();
  });

  afterEach(() => {
    page.stop();
    document.body.innerHTML = '';
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('measures surfaces and what to avoid, before the observer answers', () => {
    add('surface', [20, 300, 160, 240]);
    add('avoid', [30, 500, 60, 20]);

    expect(start().measure()).toEqual({
      width: 360,
      floor: 800,
      bottom: 800,
      ceiling: 0,
      surfaces: [{ id: expect.any(String), left: 20, right: 180, top: 300 }],
      avoid: [{ left: 30, right: 90, top: 500, bottom: 520 }],
    });
  });

  it('skips empty boxes', () => {
    ['surface', 'avoid', 'floor', 'ceiling'].forEach((name) =>
      add(name, [0, 0, 0, 0]),
    );
    expect(start().measure()).toMatchObject({
      floor: 800,
      ceiling: 0,
      surfaces: [],
      avoid: [],
    });
  });

  it('puts the floor on the highest bar', () => {
    add('floor', [0, 736, 360, 64]);
    add('floor', [0, 660, 360, 140]);
    expect(start().measure()).toMatchObject({ floor: 660, bottom: 800 });
  });

  it('keeps the ceiling at the top once the app bar is scrolled away', () => {
    const bar = add('ceiling', [0, 0, 360, 72]);
    start();
    expect(page.measure().ceiling).toBe(72);
    vi.mocked(bar.getBoundingClientRect).mockReturnValue(rect(0, -90, 360, 72));
    expect(page.measure().ceiling).toBe(0);
  });

  it('keeps the id of an element, also when it leaves and comes back', async () => {
    const card = add('surface', [0, 300, 160, 240]);
    const other = add('surface', [0, 600, 160, 240]);
    start();
    const [{ id }, { id: otherId }] = page.measure().surfaces;
    expect(id).not.toBe(otherId);
    card.remove();
    await wait();
    document.body.insertBefore(card, other);
    page.refresh();
    const now = page.measure().surfaces;
    expect(now.find(({ top }) => top === 300)?.id).toBe(id);
    expect(now.find(({ top }) => top === 600)?.id).toBe(otherId);
  });

  it('measures only what is on or near the screen', () => {
    const near = add('surface', [0, 300, 160, 240]);
    const far = add('surface', [0, 5000, 160, 240]);
    start();
    screens[0].report(far, false);
    expect(tops()).toEqual([300]);
    vi.mocked(far.getBoundingClientRect).mockClear();
    page.measure();
    expect(far.getBoundingClientRect).not.toHaveBeenCalled();
    screens[0].report(near, false);
    screens[0].report(far, true);
    expect(tops()).toEqual([5000]);
  });

  it('finds new elements by itself, a few times a second at most', async () => {
    start();
    const search = vi.spyOn(document, 'querySelectorAll');
    for (let i = 0; i < 10; i += 1) {
      add('surface', [0, i * 10, 160, 5]);
      // eslint-disable-next-line no-await-in-loop
      await vi.advanceTimersByTimeAsync(10);
    }
    expect(search).not.toHaveBeenCalled();
    await wait();
    expect(search).toHaveBeenCalledTimes(1);
    expect(tops()).toHaveLength(10);
    expect(changed).toHaveBeenCalled();
  });

  it('notices a mark that is added later', async () => {
    const card = document.body.appendChild(mark('other', [0, 300, 160, 240]));
    start();
    expect(tops()).toEqual([]);
    card.setAttribute('data-mascot-surface', 'true');
    await wait();
    expect(tops()).toEqual([300]);
  });

  it('finds them at once when asked', () => {
    start();
    add('surface', [0, 300, 160, 240]);
    page.refresh();
    expect(tops()).toEqual([300]);
  });

  it('drops a removed element at once and stops watching it', async () => {
    const card = add('surface', [0, 300, 160, 240]);
    start();
    card.remove();
    expect(tops()).toEqual([]);
    await wait();
    expect(screens[0].watched.size).toBe(0);
    // An answer that was already on its way.
    screens[0].report(card, true);
    expect(tops()).toEqual([]);
  });

  it('reads the layout only in measure', async () => {
    const card = add('surface', [0, 300, 160, 240]);
    start();
    page.refresh();
    screens[0].report(card, true);
    await wait();
    expect(card.getBoundingClientRect).not.toHaveBeenCalled();
    page.measure();
    expect(card.getBoundingClientRect).toHaveBeenCalledTimes(1);
  });

  it('lets go of everything when stopped', async () => {
    add('surface', [0, 300, 160, 240]);
    start();
    add('surface', [0, 600, 160, 240]);
    await vi.advanceTimersByTimeAsync(10);
    page.stop();
    changed.mockClear();
    add('surface', [0, 700, 160, 240]);
    await wait();
    expect(changed).not.toHaveBeenCalled();
    expect(screens[0].watched.size).toBe(0);
    expect(tops()).toEqual([]);
  });
});
