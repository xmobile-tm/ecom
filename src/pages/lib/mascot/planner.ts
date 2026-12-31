import type { MascotSettings } from '@/pages/lib/mascot/settings';
import { clamp, mix, type Surface, type World } from '@/pages/lib/mascot/world';

/** Finds out which jumps are possible, and the cheapest way somewhere. */

export interface Jump {
  to: Surface;
  /** Where he pushes off and where he comes down. */
  takeoff: number;
  landing: number;
  /** Height above the higher of the two surfaces, in body heights. */
  hop: number;
  /** Surfaces he falls through on the way. */
  ignore: Surface[];
}

export interface Arc {
  vx: number;
  vy: number;
  /** y of the highest point. */
  apex: number;
}

// All in body heights.
/** Shorter than this and it isn't clear which way he should face. */
const MIN_GAP = 0.08;
const CARD_MARGIN = 0.06;
/** Even right under the app bar he leaves the ground a little. */
const MIN_HOP = 0.05;
/** What a jump, a drop and a stop in front of a price cost, as distance. */
const JUMP_COST = 1.5;
const DROP_COST = 1;
const COVERING_COST = 4;

/** With many cards on screen, only this many are looked at. */
const NEAREST = 12;

/** The throw that takes him from one point to another. */
export function arcBetween(
  world: World,
  settings: MascotSettings,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  hop: number,
): Arc {
  const gravity = settings.gravity * world.size;
  const higher = Math.min(y0, y1);
  const wanted =
    higher - hop * world.size - settings.hopPerDistance * Math.abs(x1 - x0);
  const apex = Math.min(
    Math.max(wanted, world.highest),
    higher - MIN_HOP * world.size,
  );
  const vy = -Math.sqrt(2 * gravity * (y0 - apex));
  const time = -vy / gravity + Math.sqrt((2 * (y1 - apex)) / gravity);
  return { vx: (x1 - x0) / time, vy, apex };
}

/** Whether he comes down on nothing else before he reaches `to`. */
function isClear(
  world: World,
  gravity: number,
  arc: Arc,
  x0: number,
  to: Surface,
  others: Surface[],
) {
  return !others.some((other) => {
    if (other === to || other.top >= to.top || other.top < arc.apex) {
      return false;
    }
    const time =
      -arc.vy / gravity + Math.sqrt((2 * (other.top - arc.apex)) / gravity);
    return world.over(other, x0 + arc.vx * time, -CARD_MARGIN);
  });
}

/** The nearest usable surfaces, always with the floor and those in `keep`. */
function nearest(world: World, x: number, y: number, keep: Surface[]) {
  const always = [...new Set([...keep, world.floor])];
  const distance = (s: Surface) =>
    Math.abs(x - clamp(x, s.left, s.right)) + Math.abs(y - s.top);
  return [
    ...always,
    ...world.surfaces
      .filter((s) => !always.includes(s) && world.usable(s))
      .map((s) => ({ s, d: distance(s) }))
      .sort((a, b) => a.d - b.d)
      .slice(0, Math.max(0, NEAREST - always.length))
      .map(({ s }) => s),
  ];
}

/** Points worth trying: spread out, and just beside the ends of others. */
function spotsOn(world: World, on: Surface, all: Surface[], extra: number) {
  const [left, right] = world.range(on, true);
  const beside = 0.2 * world.size;
  const spots = Array.from({ length: 11 }, (_, i) => mix(left, right, i / 10));
  all.forEach((s) => spots.push(s.left - beside, s.right + beside));
  spots.push(extra);
  return [...new Set(spots.map(Math.round))]
    .filter((x) => x >= left && x <= right)
    .map((x) => ({
      x,
      covering: world.canRest(on, x) ? 0 : COVERING_COST * world.size,
    }));
}

/**
 * The cheapest jump from one surface to another (or along the same one), or
 * null. If he can only get down by falling through the surface he is on, he
 * drops through it; on the way to the floor he may fall through every card.
 *
 * @param x where he is now
 * @param goalX where he wants to be in the end
 * @param here jump from exactly `x`, without walking first
 */
export function bestJump(
  world: World,
  settings: MascotSettings,
  from: Surface,
  to: Surface,
  x: number,
  goalX: number,
  here = false,
  all: Surface[] = nearest(world, x, from.top, [from, to]),
): (Jump & { cost: number }) | null {
  const { size } = world;
  if (from.top - to.top > settings.highestJump * size) return null;
  const maxGap = settings.longestGap * size;
  const gravity = settings.gravity * size;

  const takeoffs = here ? [{ x, covering: 0 }] : spotsOn(world, from, all, x);
  // Along the same surface there is no reason to come down anywhere else, and
  // the shortest hop, which is the cheapest, would take him nowhere.
  const landings =
    to === from ? [{ x: goalX, covering: 0 }] : spotsOn(world, to, all, goalX);
  const pairs = takeoffs
    .flatMap((a) =>
      landings.map((b) => {
        const gap = Math.abs(b.x - a.x);
        return {
          takeoff: a.x,
          landing: b.x,
          gap,
          cost:
            Math.abs(a.x - x) +
            gap * 1.3 +
            Math.abs(b.x - goalX) * 0.6 +
            JUMP_COST * size +
            a.covering +
            b.covering,
        };
      }),
    )
    .filter(({ gap }) => gap <= maxGap && gap >= MIN_GAP * size);

  const search = (ignore: Surface[], extraCost: number) => {
    const others = all.filter((s) => !ignore.includes(s));
    let best: (Jump & { cost: number }) | null = null;
    pairs.forEach(({ takeoff, landing, cost }) => {
      if (best && cost + extraCost >= best.cost) return;
      const hop = [settings.hop, settings.highHop].find((height) =>
        isClear(
          world,
          gravity,
          arcBetween(
            world,
            settings,
            takeoff,
            from.top,
            landing,
            to.top,
            height,
          ),
          takeoff,
          to,
          others,
        ),
      );
      if (hop == null) return;
      best = { to, takeoff, landing, hop, ignore, cost: cost + extraCost };
    });
    return best;
  };

  const around = search([], 0);
  if (around || to.top <= from.top) return around;
  return search(
    to === world.floor ? world.surfaces.filter((s) => s !== to) : [from],
    DROP_COST * size,
  );
}

/**
 * The first jump of the cheapest way from (`from`, `x`) to (`to`, `goalX`), or
 * null if there is no way. Only that jump is made, then he plans again.
 */
export function route(
  world: World,
  settings: MascotSettings,
  from: Surface,
  x: number,
  to: Surface,
  goalX: number,
): Jump | null {
  interface Stop {
    cost: number;
    x: number;
    first: Jump | null;
    done: boolean;
  }
  const all = nearest(world, x, from.top, [from, to]);
  const stops = new Map<Surface, Stop>([
    [from, { cost: 0, x, first: null, done: false }],
  ]);
  const cheapestOpen = () =>
    [...stops]
      .filter(([, stop]) => !stop.done)
      .sort(([, a], [, b]) => a.cost - b.cost)[0];

  for (let open = cheapestOpen(); open; open = cheapestOpen()) {
    const [at, stop] = open;
    if (at === to) return stop.first;
    stop.done = true;
    all.forEach((next) => {
      const known = stops.get(next);
      if (known?.done) return;
      const jump = bestJump(
        world,
        settings,
        at,
        next,
        stop.x,
        next === to ? goalX : stop.x,
        false,
        all,
      );
      if (!jump || (known && known.cost <= stop.cost + jump.cost)) return;
      stops.set(next, {
        cost: stop.cost + jump.cost,
        x: jump.landing,
        first: stop.first ?? jump,
        done: false,
      });
    });
  }
  return null;
}
