import type { Area, Measured, SurfaceBox } from '@/pages/lib/mascot/world';

const SURFACE = 'data-mascot-surface';
const AVOID = 'data-mascot-avoid';
const FLOOR = 'data-mascot-floor';
const CEILING = 'data-mascot-ceiling';
const MARKS = [SURFACE, AVOID, FLOOR, CEILING];
const MARKED = MARKS.map((mark) => `[${mark}]`).join();

/** The marked elements are searched for at most this often, in ms. */
const FIND_EVERY = 250;
/** Elements this close to the screen are measured too, for fast scrolling. */
const NEARBY = '50% 0px';

/**
 * Finds what Max can stand on in the real page, and where it is now:
 *
 *   const page = new Page(wakeUp);
 *   // every frame he is awake: read first, then move and draw
 *   world.update(page.measure());
 *   // after a page change
 *   page.refresh();
 *   // when he is hidden
 *   page.stop();
 *
 * It never changes the page. Only `measure` reads the layout, so call it before
 * anything is written in a frame. New and removed elements are noticed by
 * themselves; `changed` is called then, and when one comes on or off the
 * screen, so that a sleeping Max can look again.
 *
 * Things also move without that: a late picture, an opened section, a resized
 * window. So while he sleeps, still measure about once a second and on resize,
 * and wake him if he is no longer `resting`:
 *
 *   world.update(page.measure());
 *   if (!brain.resting) wakeUp();
 */
export class Page {
  private readonly ids = new WeakMap<Element, string>();

  private lastId = 0;

  /** All marked elements, and those on or near the screen. */
  private found = new Set<Element>();

  private readonly near = new Set<Element>();

  private timer: number | null = null;

  private readonly screen: IntersectionObserver;

  private readonly content: MutationObserver;

  private readonly changed: () => void;

  constructor(changed: () => void = () => undefined) {
    this.changed = changed;
    this.screen = new IntersectionObserver(
      (entries) => {
        entries.forEach(({ target, isIntersecting }) => {
          // A late message about an element that is gone.
          if (!this.found.has(target)) return;
          if (isIntersecting) this.near.add(target);
          else this.near.delete(target);
        });
        this.changed();
      },
      { rootMargin: NEARBY },
    );
    this.content = new MutationObserver(() => {
      this.timer ??= window.setTimeout(this.refresh, FIND_EVERY);
    });
    this.content.observe(document.body, {
      childList: true,
      subtree: true,
      attributeFilter: MARKS,
    });
    this.refresh();
  }

  /** Looks for the marked elements now instead of a moment later. */
  refresh = () => {
    this.cancel();
    const found = new Set(document.querySelectorAll(MARKED));
    const gone = [...this.found].filter((element) => !found.has(element));
    const added = [...found].filter((element) => !this.found.has(element));
    this.found = found;
    gone.forEach((element) => {
      this.screen.unobserve(element);
      this.near.delete(element);
    });
    added.forEach((element) => {
      // Counts as near until the observer has had a look at it.
      this.near.add(element);
      this.screen.observe(element);
    });
    if (gone.length || added.length) this.changed();
  };

  /** Where everything is on the screen now. Reads only. */
  measure(): Measured {
    const bottom = window.innerHeight;
    const surfaces: SurfaceBox[] = [];
    const avoid: Area[] = [];
    let floor = bottom;
    let ceiling = 0;
    this.near.forEach((element) => {
      if (!element.isConnected) return;
      const box = element.getBoundingClientRect();
      if (!box.width || !box.height) return;
      const { left, right, top } = box;
      if (element.hasAttribute(SURFACE)) {
        surfaces.push({ id: this.idOf(element), left, right, top });
      }
      if (element.hasAttribute(AVOID)) {
        avoid.push({ left, right, top, bottom: box.bottom });
      }
      if (element.hasAttribute(FLOOR) && box.bottom > 0) {
        floor = Math.min(floor, top);
      }
      if (element.hasAttribute(CEILING)) {
        ceiling = Math.max(ceiling, box.bottom);
      }
    });
    return {
      width: document.documentElement.clientWidth,
      floor,
      bottom,
      ceiling,
      surfaces,
      avoid,
    };
  }

  /** Lets go of the page. Make a new one to start again. */
  stop() {
    this.cancel();
    this.content.disconnect();
    this.screen.disconnect();
    this.found.clear();
    this.near.clear();
  }

  private cancel() {
    if (this.timer != null) window.clearTimeout(this.timer);
    this.timer = null;
  }

  private idOf(element: Element) {
    let id = this.ids.get(element);
    if (!id) {
      this.lastId += 1;
      id = `element-${this.lastId}`;
      this.ids.set(element, id);
    }
    return id;
  }
}
