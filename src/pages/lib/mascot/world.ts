/**
 * What Max can stand on, in screen coordinates (y grows downwards).
 *
 * The page is measured elsewhere and handed in with `update`; nothing here
 * touches it. Surfaces keep their object between updates, so the rest of the
 * code can hold on to one and ask `has` whether it still exists.
 */

export const mix = (a: number, b: number, t: number) => a + (b - a) * t;
export const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, value));

export const FLOOR_ID = 'floor';

/** A top edge, as measured. Ids must stay the same for the same element. */
export interface SurfaceBox {
  id: string;
  left: number;
  right: number;
  top: number;
}

export interface Surface extends SurfaceBox {
  /** `top` at the last movement step, to notice him being passed. */
  was: number;
}

/** Something he may walk past but never rests in front of (price, button). */
export interface Area {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

export interface Measured {
  width: number;
  /** The line he stands on when he is on no element. */
  floor: number;
  /** Bottom of the screen. Lower than the floor when there is a bottom menu. */
  bottom?: number;
  /** Bottom of the app bar. */
  ceiling: number;
  surfaces: SurfaceBox[];
  avoid?: Area[];
}

// All in body heights.
const BODY_HALF = 0.32;
/** Closest his middle comes to the end of a surface. */
const INSET = 0.13;
/** And to the side of the screen, where his arms would be cut off. */
const SCREEN_INSET = 0.3;
/** Closest to the end that a stop or a landing is planned. */
const EDGE = 0.2;
const MIN_WIDTH = 0.6;
/** Slack for planned stops, as he may stop slightly off. */
const REST_MARGIN = 0.08;
/** How far his boots hang below the edge he sits on, with some slack. */
export const SEATED_DROP = 0.25;
/** How far they reach to each side of his middle. */
export const SEATED_BOOTS_HALF = 0.2;
/** Highest his feet go: his head may leave the screen, his feet may not. */
const HIGHEST_FEET = 0.15;

export class World {
  width = 0;

  bottom = 0;

  ceiling = 0;

  floor: Surface = { id: FLOOR_ID, left: 0, right: 0, top: 0, was: 0 };

  /** The floor first, then the elements. */
  surfaces: Surface[] = [this.floor];

  avoid: Area[] = [];

  /** Max's height in pixels. */
  readonly size: number;

  constructor(size: number) {
    this.size = size;
  }

  /** Call with fresh positions, every frame while they may be changing. */
  update({ width, floor, bottom, ceiling, surfaces, avoid }: Measured) {
    if (this.width === 0) this.floor.was = floor;
    this.width = width;
    this.bottom = Math.max(bottom ?? floor, floor);
    this.ceiling = ceiling;
    this.avoid = avoid ?? [];
    Object.assign(this.floor, { right: width, top: floor });
    const known = new Map(this.surfaces.map((s) => [s.id, s]));
    this.surfaces = [
      this.floor,
      ...surfaces
        .filter(({ id }) => id !== FLOOR_ID)
        .map(({ id, left, right, top }) =>
          Object.assign(known.get(id) ?? { was: top }, {
            id,
            left,
            right,
            top,
          }),
        ),
    ];
  }

  has(surface: Surface) {
    return this.surfaces.includes(surface);
  }

  /** On screen, wide enough, and with room for him under the app bar. */
  usable = (surface: Surface) => {
    if (surface === this.floor) return true;
    return (
      surface.top < this.floor.top &&
      surface.top - this.size >= this.ceiling &&
      Math.min(surface.right, this.width) - Math.max(surface.left, 0) >=
        MIN_WIDTH * this.size
    );
  };

  /** Smallest y (highest point) for his feet. */
  get highest() {
    return this.ceiling + HIGHEST_FEET * this.size;
  }

  /** Where his middle can be on a surface; `planned` keeps off the very end. */
  range(surface: SurfaceBox, planned = false): [number, number] {
    const inset = (planned ? EDGE : INSET) * this.size;
    const side = SCREEN_INSET * this.size;
    const left = Math.max(surface.left + inset, side);
    const right = Math.min(surface.right - inset, this.width - side);
    return left <= right
      ? [left, right]
      : [mix(left, right, 0.5), mix(left, right, 0.5)];
  }

  /** Whether his feet are over a surface, `margin` heights in from its ends. */
  over(surface: SurfaceBox, x: number, margin = 0.04) {
    const inset = margin * this.size;
    return x > surface.left + inset && x < surface.right - inset;
  }

  /** Whether he would cover nothing important when standing at x. */
  canRest(surface: Surface, x: number, margin = 0) {
    return (
      this.usable(surface) &&
      this.isFree(x, BODY_HALF + margin, surface.top - this.size, surface.top)
    );
  }

  /**
   * The same for sitting, where his boots hang in front of what is below. So
   * never on the floor: they would cover the bottom menu or leave the screen.
   */
  canSit({ top }: Surface, x: number) {
    const boots = top + SEATED_DROP * this.size;
    return (
      boots <= this.floor.top &&
      this.isFree(x, BODY_HALF, top - this.size, top) &&
      this.isFree(x, SEATED_BOOTS_HALF, top, boots)
    );
  }

  /** Whether nothing important is in a box around x, `half` heights wide. */
  private isFree(x: number, half: number, top: number, bottom: number) {
    const left = x - half * this.size;
    const right = x + half * this.size;
    return !this.avoid.some(
      (area) =>
        area.left < right &&
        area.right > left &&
        area.top < bottom &&
        area.bottom > top,
    );
  }

  /** Places on a surface where he may stop. Empty if there are none. */
  restSpots(surface: Surface): number[] {
    if (!this.usable(surface)) return [];
    const [left, right] = this.range(surface, true);
    const beside = (BODY_HALF + REST_MARGIN) * this.size + 0.5;
    const spots = Array.from({ length: 13 }, (_, i) =>
      mix(left, right, i / 12),
    );
    this.avoid.forEach((area) => {
      spots.push(area.left - beside, area.right + beside);
    });
    return spots.filter(
      (x) => x >= left && x <= right && this.canRest(surface, x, REST_MARGIN),
    );
  }

  /**
   * The first surface his feet come down on during one step from (x0, y0) to
   * (x1, y1). It compares him with where each surface was and is now, so
   * neither his speed nor a fast scroll can carry him through one. Surfaces are
   * one-way: coming from below never counts.
   */
  landing(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    ignore: Surface[] = [],
  ): { surface: Surface; x: number } | null {
    let first: { surface: Surface; x: number; at: number } | null = null;
    this.surfaces.forEach((surface) => {
      const before = y0 - surface.was;
      const after = y1 - surface.top;
      if (before > 0 || after < 0) return;
      if (ignore.includes(surface) || !this.usable(surface)) return;
      const at = after === before ? 0 : -before / (after - before);
      const x = mix(x0, x1, at);
      if (surface !== this.floor && !this.over(surface, x)) return;
      if (!first || at < first.at) first = { surface, x, at };
    });
    return first;
  }

  /** Ends a movement step: from here on, surfaces are compared with now. */
  settle() {
    this.surfaces.forEach((surface) => {
      surface.was = surface.top;
    });
  }
}
