import { Body, TICK } from '@/pages/lib/mascot/body';
import { Brain } from '@/pages/lib/mascot/brain';
import { bestJump, route } from '@/pages/lib/mascot/planner';
import {
  SETTING_ROWS,
  STARTING_SETTINGS,
  type MascotSettings,
} from '@/pages/lib/mascot/settings';
import {
  mix,
  World,
  type Area,
  type Measured,
  type Surface,
  type SurfaceBox,
} from '@/pages/lib/mascot/world';
import { describe, expect, it } from 'vitest';

// What `stride` gave for the drawing of demo 3.
const stride = (run: number) => mix(0.507, 1.025, run);

/** Same numbers every run. */
const dice =
  (seed = 1) =>
  () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };

const card = (
  id: string,
  left: number,
  top: number,
  width: number,
): SurfaceBox => ({ id, left, right: left + width, top });

/** The cards of demo 3 on a desktop. */
const DEMO: Measured = {
  width: 960,
  floor: 656,
  ceiling: 0,
  surfaces: [
    card('c1', 29, 500, 192),
    card('c2', 269, 330, 192),
    card('c3', 509, 430, 192),
    card('c4', 768, 200, 173),
  ],
};

/** The same on a phone. */
const DEMO_PHONE: Measured = {
  width: 343,
  floor: 656,
  ceiling: 0,
  surfaces: [
    card('c1', 10, 520, 137),
    card('c2', 189, 400, 137),
    card('c3', 10, 300, 137),
    card('c4', 189, 195, 137),
  ],
};

const PITCH = 252;

/** A real product grid on a phone: two columns, 12px apart. */
const grid = (scroll = 0, prices = true): Measured => {
  const rows = [0, 1, 2, 3, 4, 5].map((row) => 160 + row * PITCH - scroll);
  const columns = [20, 193];
  const avoid: Area[] = rows.flatMap((top) =>
    columns.map((left) => ({
      left: left + 12,
      right: left + 72,
      top: top + 210,
      bottom: top + 228,
    })),
  );
  return {
    width: 375,
    floor: 736,
    bottom: 800,
    ceiling: 56,
    surfaces: rows.flatMap((top, row) =>
      columns.map((left, column) => card(`${row}-${column}`, left, top, 162)),
    ),
    avoid: prices ? avoid : [],
  };
};

const setUp = (
  measured: Measured,
  {
    size = 80,
    settings = {},
    seed = 1,
  }: { size?: number; settings?: Partial<MascotSettings>; seed?: number } = {},
) => {
  const world = new World(size);
  world.update(measured);
  const body = new Body(world, { ...STARTING_SETTINGS, ...settings }, stride);
  const brain = new Brain(body, dice(seed));
  const surface = (id: string) => world.surfaces.find((s) => s.id === id);
  return { world, body, brain, surface };
};

/** Never thinks of anything by himself. */
const PATIENT = { restMin: 1e6, restMax: 1e6 };
/** Not even once, at the very start: he only sits, where he can. */
const LAZY = { ...PATIENT, strollWeight: 0, jumpWeight: 0, runWeight: 0 };

type Setup = ReturnType<typeof setUp>;

const run = (
  { brain }: Setup,
  seconds: number,
  until: () => boolean = () => false,
) => {
  for (let i = 0; i < seconds / TICK; i += 1) {
    brain.step();
    if (until()) return true;
  }
  return false;
};

const place = ({ body }: Setup, surface: Surface, x: number) => {
  body.dropIn(surface, x);
  for (let i = 0; i < 3000 && body.state !== 'idle'; i += 1) body.step();
  expect(body.on).toBe(surface);
};

const still = ({ brain, body }: Setup) =>
  !brain.goal && body.free && body.turn === 0;

const atEnd = (end: 'min' | 'max') =>
  Object.fromEntries(
    SETTING_ROWS.map((row) => [row.key, row[end]]),
  ) as MascotSettings;

describe('landing', () => {
  const empty: Measured = { width: 375, floor: 700, ceiling: 0, surfaces: [] };

  it.each([1, 100, 1500, 20000, 500000])(
    'never falls through a card at %i px/s',
    (speed) => {
      const max = setUp({ ...empty, surfaces: [card('a', 50, 400, 200)] });
      max.body.dropIn(max.surface('a'), 150);
      max.body.vy = speed;
      run(max, 5, () => max.body.on != null);
      expect(max.body.on?.id).toBe('a');
      expect(max.body.y).toBe(400);
    },
  );

  it('passes up through a card and lands on it from above', () => {
    const max = setUp({ ...empty, surfaces: [card('a', 50, 500, 200)] });
    place(max, max.world.floor, 100);
    const jump = bestJump(
      max.world,
      max.body.settings,
      max.world.floor,
      max.surface('a'),
      100,
      150,
    );
    max.body.jumpTo(jump);
    run(max, 5, () => max.body.state === 'land');
    expect(max.body.on?.id).toBe('a');
  });

  it.each([-3000, -600, 600, 3000])(
    'lands on a card that moves at %i px/s',
    (speed) => {
      const from = speed < 0 ? 690 : -200;
      let top = from;
      const max = setUp({ ...empty, surfaces: [card('a', 0, top, 375)] });
      max.body.dropIn(max.surface('a'), 150);
      max.body.y = 300;
      if (speed > 0) max.body.vy = speed + 1000;
      // It overtakes him from below, or he catches up with it from above.
      if (speed > 0) top = 320;
      max.world.update({ ...empty, surfaces: [card('a', 0, top, 375)] });
      max.world.settle();
      for (let i = 0; i < 600 && !max.body.on; i += 1) {
        top += speed * TICK;
        max.world.update({ ...empty, surfaces: [card('a', 0, top, 375)] });
        max.brain.body.step();
      }
      expect(max.body.on?.id).toBe('a');
      expect(max.body.y).toBeCloseTo(top);
    },
  );

  it('ends on the floor even if the floor moves up past him', () => {
    const max = setUp(empty);
    max.body.dropIn(max.world.floor, 100);
    max.body.y = 650;
    max.world.update({ ...empty, floor: 500 });
    run(max, 1, () => max.body.on != null);
    expect(max.body.y).toBe(500);
  });

  it('does not land where there is no room under the app bar', () => {
    const max = setUp({
      ...empty,
      ceiling: 56,
      surfaces: [card('a', 0, 100, 375)],
    });
    max.body.dropIn(max.world.floor, 100);
    run(max, 5, () => max.body.on != null);
    expect(max.body.on).toBe(max.world.floor);
  });

  it('moves the same at any screen refresh rate', () => {
    const ends = [1 / 144, 1 / 60, 1 / 25].map((frame) => {
      const max = setUp(DEMO);
      for (let t = 0; t < 10; t += frame) max.brain.advance(frame);
      return max.body.on?.id;
    });
    expect(new Set(ends).size).toBe(1);
  });

  it('catches up at most 0.05 s after a pause', () => {
    const max = setUp(empty);
    max.brain.advance(TICK * 1.5);
    const { time } = max.body;
    max.brain.advance(60);
    expect(max.body.time - time).toBeLessThanOrEqual(0.05 + TICK);
  });
});

describe('planned jumps (the round trips of demo 3)', () => {
  it.each([
    ['desktop', DEMO, 110],
    ['phone', DEMO_PHONE, 80],
    ['real grid on a phone', grid(0, false), 80],
    ['real grid with prices', grid(0), 80],
  ] as const)('all land where planned: %s', (_, measured, size) => {
    const max = setUp(measured, { size, settings: PATIENT });
    const { world, body, brain } = max;
    // Dice weights don't matter: he only goes where he is sent.
    place(max, world.floor, 100);
    let jumps = 0;
    const travel = (to: Surface, share: number) => {
      const spots = world.restSpots(to);
      expect(spots.length).toBeGreaterThan(0);
      const x = spots[Math.round(share * (spots.length - 1))];
      expect(brain.goTo(to, x)).toBe(true);
      let planned = body.jump;
      const arrived = run(max, 60, () => {
        if (body.state === 'push') planned = body.jump;
        if (body.state === 'land' && body.time <= TICK) {
          jumps += 1;
          expect(body.on).toBe(planned.to);
          expect(Math.abs(body.x - planned.landing)).toBeLessThan(2);
        }
        return still(max);
      });
      expect(arrived).toBe(true);
      expect(body.on).toBe(to);
      expect(Math.abs(body.x - x)).toBeLessThan(0.06 * size);
    };
    const surfaces = world.surfaces.filter(world.usable);
    for (let k = 0; k < 4; k += 1) {
      surfaces.forEach((a) =>
        surfaces.forEach((b) => {
          if (a === b) return;
          travel(a, k / 3);
          travel(b, 1 - k / 3);
        }),
      );
    }
    expect(jumps).toBeGreaterThan(surfaces.length * 4);
  });

  it('covers a row of real product cards', () => {
    const { world, body, surface } = setUp(grid());
    [
      ['1-0', '0-0'],
      ['1-0', '0-1'],
    ].forEach(([from, to]) =>
      expect(
        route(
          world,
          body.settings,
          surface(from),
          120,
          surface(to),
          surface(to).left + 100,
        )?.to.id,
      ).toBe(to),
    );
  });

  it('finds a way quickly with many cards on screen', () => {
    const surfaces = Array.from({ length: 60 }, (_, i) =>
      card(`${i}`, (i % 10) * 190, 150 + Math.floor(i / 10) * 140, 175),
    );
    const max = setUp({ width: 1900, floor: 1000, ceiling: 60, surfaces });
    const started = performance.now();
    for (let i = 0; i < 10; i += 1) {
      route(
        max.world,
        max.body.settings,
        max.world.floor,
        100,
        max.surface('45'),
        1050,
      );
    }
    // Far above what it takes, only to catch a disaster.
    expect((performance.now() - started) / 10).toBeLessThan(100);
  });
});

describe('dropping through', () => {
  it('falls through his own card onto the next one below', () => {
    const max = setUp(grid(0, false));
    const from = max.surface('0-0');
    const below = max.surface('1-0');
    const jump = bestJump(max.world, max.body.settings, from, below, 100, 100);
    expect(jump.ignore).toEqual([from]);
    place(max, from, 100);
    max.body.jumpTo(jump);
    run(max, 5, () => max.body.state === 'land');
    expect(max.body.on).toBe(below);
  });

  it('falls through every card on the way to the floor', () => {
    const max = setUp(grid(0, false));
    place(max, max.surface('0-0'), 100);
    max.body.jumpTo(
      bestJump(
        max.world,
        max.body.settings,
        max.surface('0-0'),
        max.world.floor,
        100,
        100,
      ),
    );
    run(max, 5, () => max.body.state === 'land');
    expect(max.body.on).toBe(max.world.floor);
  });
});

describe('no way there', () => {
  it('says so and stays where he is', () => {
    const max = setUp(
      { ...DEMO_PHONE, surfaces: [card('high', 10, 100, 300)] },
      { settings: LAZY },
    );
    place(max, max.world.floor, 100);
    const high = max.surface('high');
    expect(
      route(max.world, max.body.settings, max.world.floor, 100, high, 150),
    ).toBeNull();
    expect(max.brain.goTo(high, 150)).toBe(false);
    run(max, 2);
    expect(max.body.on).toBe(max.world.floor);
    expect(still(max)).toBe(true);
  });
});

describe('a page that changes', () => {
  it('falls when the card he is on is removed', () => {
    const max = setUp(DEMO, { size: 110, settings: PATIENT });
    place(max, max.surface('c2'), 360);
    max.world.update({
      ...DEMO,
      surfaces: DEMO.surfaces.filter(({ id }) => id !== 'c2'),
    });
    run(max, 0.1);
    expect(max.body.state).toBe('air');
    run(max, 3, () => max.body.on != null);
    expect(max.body.on).toBe(max.world.floor);
  });

  it.each(['crouch', 'push', 'air'])(
    'survives the target being removed during the %s',
    (state) => {
      const max = setUp(DEMO, { size: 110, settings: PATIENT });
      place(max, max.surface('c1'), 120);
      expect(max.brain.goTo(max.surface('c2'), 360)).toBe(true);
      expect(run(max, 10, () => max.body.state === state)).toBe(true);
      max.world.update({
        ...DEMO,
        surfaces: DEMO.surfaces.filter(({ id }) => id !== 'c2'),
      });
      expect(run(max, 10, () => still(max))).toBe(true);
      expect(max.world.has(max.body.on)).toBe(true);
    },
  );

  it('rides along with his card, up, down and sideways', () => {
    const max = setUp(DEMO, { size: 110, settings: PATIENT });
    place(max, max.surface('c2'), 360);
    max.world.update({
      ...DEMO,
      surfaces: DEMO.surfaces.map((s) => ({
        ...s,
        left: s.left + 30,
        right: s.right + 30,
        top: s.top - 70,
      })),
    });
    // Even in a frame that is too short for a step.
    max.brain.advance(0);
    expect([max.body.x, max.body.y]).toEqual([390, 260]);
  });

  it('stands on the floor once his card sinks below it', () => {
    const max = setUp(grid(0), { settings: PATIENT });
    place(max, max.surface('1-0'), 130);
    for (let scroll = 0; scroll > -400; scroll -= 10) {
      max.brain.scrolled();
      max.world.update(grid(scroll));
      max.brain.advance(1 / 60);
      expect(max.body.y).toBeLessThanOrEqual(736);
    }
    expect(max.body.on).toBe(max.world.floor);
  });

  it('goes off the top with his card, waits, then drops in', () => {
    const max = setUp(grid(0), { settings: PATIENT });
    place(max, max.surface('0-0'), 130);
    for (let scroll = 0; scroll < 600; scroll += 10) {
      max.brain.scrolled();
      max.world.update(grid(scroll));
      max.brain.advance(1 / 60);
      expect(max.body.on?.id).toBe('0-0');
    }
    run(max, 0.1);
    expect(max.body.on?.id).toBe('0-0');
    run(max, 0.5, () => max.body.state === 'air');
    expect(max.body.state).toBe('air');
    expect(max.body.y).toBeLessThan(80);
    run(max, 5, () => max.body.on != null);
    expect(max.world.usable(max.body.on)).toBe(true);
  });

  it('starts nothing while the page scrolls', () => {
    const max = setUp(DEMO, {
      size: 110,
      settings: { restMin: 0, restMax: 0 },
    });
    place(max, max.world.floor, 480);
    for (let i = 0; i < 1200; i += 1) {
      if (i % 12 === 0) max.brain.scrolled();
      max.brain.step();
      expect(max.body.state).toBe('idle');
    }
  });

  it('drops in from the top after a page change', () => {
    const max = setUp(grid(0), { settings: PATIENT });
    place(max, max.surface('1-1'), 300);
    max.world.update(grid(3));
    max.brain.pageJumped();
    expect(max.body.state).toBe('away');
    expect(run(max, 5, () => max.body.on != null)).toBe(true);
  });
});

describe('dragging', () => {
  const thrown = (dx: number, dy: number, pause = 0) => {
    const max = setUp(grid(0), { settings: PATIENT });
    place(max, max.world.floor, 180);
    max.brain.grab(180, 700, 1000);
    for (let i = 1; i <= 10; i += 1) {
      max.brain.dragTo(180 + dx * i, 700 + dy * i, 1000 + i * 10);
      max.brain.step();
    }
    max.brain.release(1100 + pause);
    return max;
  };

  it('hangs below the finger and stays on the screen', () => {
    const max = setUp(grid(0));
    place(max, max.world.floor, 180);
    max.brain.grab(170, 690, 0);
    max.brain.dragTo(250, 300, 500);
    run(max, 2);
    expect(max.body.x).toBeCloseTo(250);
    expect(max.body.y).toBeCloseTo(300 + 0.85 * 80);
    max.brain.dragTo(-500, 5000, 600);
    run(max, 1);
    // With his arms, too.
    expect(max.body.x).toBeCloseTo(0.3 * 80);
    expect(max.body.y).toBe(736);
  });

  it('keeps the speed of the finger, up to the limit', () => {
    const { body } = thrown(5, -3);
    expect(body.vx).toBeCloseTo(500);
    expect(body.vy).toBeCloseTo(-300);
    const fast = thrown(80, -80).body;
    expect(Math.hypot(fast.vx, fast.vy)).toBeCloseTo(20 * 80);
  });

  it('is thrown on a slow phone, which rarely tells where the finger is', () => {
    const max = setUp(grid(0), { settings: PATIENT });
    max.brain.grab(100, 500, 0);
    max.brain.dragTo(130, 480, 60);
    max.brain.dragTo(160, 460, 120);
    max.brain.release(180);
    expect(max.body.vx).toBeCloseTo(30 / 0.12);
    expect(max.body.vy).toBeCloseTo(-20 / 0.12);
  });

  it('just falls when the finger had stopped', () => {
    const { body } = thrown(5, -3, 200);
    expect([body.vx, body.vy]).toEqual([0, 0]);
  });

  it.each([
    [80, -80],
    [-80, -80],
    [0, -90],
    [90, 0],
  ])('never leaves the screen when thrown by %i, %i', (dx, dy) => {
    const max = thrown(dx, dy);
    const landed = run(max, 10, () => {
      expect(max.body.x).toBeGreaterThan(0);
      expect(max.body.x).toBeLessThan(375);
      expect(max.body.y).toBeGreaterThan(56);
      return max.body.on != null;
    });
    expect(landed).toBe(true);
    expect(run(max, 20, () => still(max))).toBe(true);
  });
});

describe('a finger resting on him', () => {
  it('stops him and keeps him there until it is gone', () => {
    const max = setUp(grid(0));
    place(max, max.world.floor, 40);
    max.brain.goTo(max.world.floor, 330);
    run(max, 0.5);
    max.brain.hold(true);
    run(max, 1);
    const { x } = max.body;
    run(max, 60);
    expect(max.body.x).toBe(x);
    expect(max.body.state).toBe('idle');
    expect(max.brain.resting).toBe(false);
    max.brain.hold(false);
    expect(run(max, 60, () => max.body.state !== 'idle')).toBe(true);
  });
});

describe('a tap', () => {
  // The top of a product page: the floor is all there is, with the price and
  // the heart button just above it.
  it.each([
    ['a phone', 80, 384, 164],
    ['a computer', 110, 1280, 600],
  ])(
    'makes him hop along the floor when there is nothing else, on %s',
    (_, size, width, x) => {
      const floor = 584;
      const measured: Measured = {
        width,
        floor,
        bottom: 704,
        ceiling: 0,
        surfaces: [],
        avoid: [
          { left: 16, right: 123, top: 578, bottom: 604 },
          { left: 324, right: 368, top: 524, bottom: 568 },
        ],
      };
      for (let seed = 1; seed <= 20; seed += 1) {
        const max = setUp(measured, { size, settings: PATIENT, seed });
        place(max, max.world.floor, x);
        max.brain.tap();
        expect(run(max, 1, () => max.body.state === 'air')).toBe(true);
        run(max, 2, () => max.body.state !== 'air');
        expect(max.body.state).toBe('land');
        expect(Math.abs(max.body.x - x)).toBeGreaterThan(0.7 * size);
        expect(max.world.canRest(max.world.floor, max.body.x)).toBe(true);
      }
    },
  );

  it.each([1, 2, 3, 4, 5, 6, 7, 8])(
    'makes him hop away at once (%i)',
    (seed) => {
      const max = setUp(grid(0), { settings: PATIENT, seed });
      place(max, max.surface('1-0'), 130);
      max.brain.tap();
      expect(run(max, 1, () => max.body.state === 'air')).toBe(true);
      run(max, 5, () => max.body.on != null);
      const far =
        Math.abs(max.body.x - 130) > 50 || Math.abs(max.body.y - 412) > 80;
      expect(far).toBe(true);
    },
  );

  describe.each<[string, Measured, string, number]>([
    ['cards', grid(0), '1-0', 130],
    ['only the floor', { ...grid(0), surfaces: [], avoid: [] }, 'floor', 180],
  ])(
    'at the limits of the settings, on a page with %s',
    (_, measured, id, x) => {
      const limits = (['min', 'max'] as const).flatMap((end) => [
        ...SETTING_ROWS.map(
          (row) =>
            [`${row.key} at its ${end}`, { [row.key]: row[end] }] as const,
        ),
        [`everything at its ${end}`, atEnd(end)] as const,
      ]);

      it.each(limits)('makes him hop away and land: %s', (__, settings) => {
        const max = setUp(measured, {
          size: settings.heightPhone,
          settings: { ...settings, ...PATIENT },
        });
        place(max, id === 'floor' ? max.world.floor : max.surface(id), x);
        max.brain.tap();
        const left = () => ['air', 'away'].includes(max.body.state);
        expect(run(max, 4, left)).toBe(true);
        // Out at the bottom and back in from the top is fine, too.
        expect(run(max, 8, () => max.body.on != null)).toBe(true);
      });
    },
  );

  it('works while he sits and while he walks', () => {
    const max = setUp(grid(0), { settings: PATIENT });
    place(max, max.world.floor, 40);
    max.body.sit();
    max.brain.tap();
    expect(run(max, 1, () => max.body.state === 'air')).toBe(true);
    run(max, 20, () => still(max));
    place(max, max.world.floor, 40);
    max.brain.goTo(max.world.floor, 330);
    run(max, 1);
    expect(max.body.state).toBe('walk');
    max.brain.tap();
    expect(run(max, 1.2, () => max.body.state === 'air')).toBe(true);
  });
});

describe('speeding up and stopping', () => {
  const pairs = [0.05, 0.25, 1].flatMap((startTime) =>
    [0.05, 0.22, 1].map((stopTime) => ({ startTime, stopTime })),
  );

  it.each(pairs)(
    'takes the set time and never walks past the goal: %o',
    (times) => {
      // Short, walking and running distances.
      [0.5, 1, 2, 3.58, 5].forEach((heights) => {
        const max = setUp(
          { ...DEMO, surfaces: [] },
          { size: 110, settings: { ...times, ...PATIENT } },
        );
        const { body, brain, world } = max;
        place(max, world.floor, 100);
        const goal = 100 + heights * 110;
        brain.goTo(world.floor, goal);
        let up = 0;
        let last = 0;
        const arrived = run(max, 20, () => {
          const change = body.swing - last;
          last = body.swing;
          up = Math.max(up, change);
          expect(body.x).toBeLessThan(goal + 0.1);
          return still(max);
        });
        expect(arrived).toBe(true);
        expect(goal - body.x).toBeLessThan(0.06 * 110);
        expect(TICK / up).toBeCloseTo(times.startTime);
      });
    },
  );

  it.each([0.05, 0.22, 1])(
    'stops in %f s, where he said he would or before',
    (stopTime) => {
      const max = setUp(
        { ...DEMO, surfaces: [] },
        { size: 110, settings: { stopTime, ...PATIENT } },
      );
      const { body, brain, world } = max;
      place(max, world.floor, 100);
      brain.goTo(world.floor, 900);
      run(max, 2);
      expect(body.swing).toBe(1);
      const { x, stopsAt } = body;
      brain.hold(true);
      let seconds = 0;
      run(max, 3, () => {
        seconds += TICK;
        return body.swing === 0;
      });
      expect(Math.abs(seconds - stopTime)).toBeLessThan(2 * TICK);
      expect(body.x).toBeGreaterThan(x);
      expect(body.x).toBeLessThan(stopsAt + 1);
    },
  );

  it.each([0.05, 1])(
    'hops away when tapped while he runs, stopping in %f s',
    (stopTime) => {
      for (let seed = 1; seed <= 10; seed += 1) {
        const max = setUp(grid(0), {
          settings: { stopTime, ...PATIENT },
          seed,
        });
        place(max, max.world.floor, 40);
        max.brain.goTo(max.world.floor, 330, true);
        run(max, 0.8);
        max.brain.tap();
        expect(run(max, 4, () => max.body.state === 'air')).toBe(true);
        expect(run(max, 8, () => max.body.on != null)).toBe(true);
      }
    },
  );
});

describe('the short pause', () => {
  it.each([0.1, 0.3, 3])('is %f s before he drops in', (shortRest) => {
    const max = setUp(DEMO, {
      size: 110,
      settings: { shortRest, ...PATIENT },
    });
    // He came by himself, so he has a long rest ahead that is cut short.
    expect(run(max, 10, () => max.body.state === 'idle')).toBe(true);
    max.brain.pageJumped();
    const { scrollWait } = max.body.settings;
    let seconds = 0;
    run(max, 10, () => {
      seconds += TICK;
      return max.body.state === 'air';
    });
    expect(Math.abs(seconds - scrollWait - shortRest)).toBeLessThan(4 * TICK);
  });

  it.each([0.1, 0.3, 3])('is %f s after he stood up', (shortRest) => {
    const max = setUp(DEMO, {
      size: 110,
      settings: { shortRest, sitWeight: 0, jumpWeight: 0, runWeight: 0 },
    });
    place(max, max.surface('c1'), 80);
    max.body.sit();
    expect(max.body.state).toBe('sit');
    expect(run(max, 20, () => max.body.state === 'idle')).toBe(true);
    let seconds = 0;
    run(max, 10, () => {
      seconds += TICK;
      return max.brain.goal != null;
    });
    expect(Math.abs(seconds - shortRest)).toBeLessThan(4 * TICK);
  });
});

describe('sitting', () => {
  const CARD: Measured = {
    width: 375,
    floor: 736,
    bottom: 800,
    ceiling: 0,
    surfaces: [card('a', 20, 400, 300)],
  };
  /** Stands on the card at 170, then the page looks like `next`. */
  const seated = (next: Partial<Measured> = {}, sitFirst = false) => {
    const max = setUp(CARD, { settings: PATIENT });
    place(max, max.surface('a'), 170);
    if (sitFirst) max.body.sit();
    max.world.update({ ...CARD, ...next });
    if (sitFirst) max.body.follow();
    else max.body.sit();
    return max;
  };

  it('sits down where his boots cover nothing', () => {
    expect(seated().body.state).toBe('sit');
    // Beside his boots, though in the reach of his arms.
    const heart = { left: 188, right: 220, top: 405, bottom: 437 };
    expect(seated({ avoid: [heart] }).body.state).toBe('sit');
  });

  it('stays standing where his boots would cover a button', () => {
    const button = { left: 160, right: 200, top: 410, bottom: 440 };
    const max = seated({ avoid: [button] });
    expect(max.world.canRest(max.body.on, max.body.x)).toBe(true);
    expect(max.body.state).toBe('idle');
  });

  it('never sits on the floor, above the bottom menu', () => {
    const max = setUp(CARD, { settings: PATIENT });
    place(max, max.world.floor, 170);
    max.body.sit();
    expect(max.body.state).toBe('idle');
  });

  it('stands up when his card comes down to the bottom menu', () => {
    const at = (top: number) => ({ surfaces: [card('a', 20, top, 300)] });
    expect(seated(at(700), true).body.state).toBe('sit');
    expect(seated(at(725), true).body.state).toBe('idle');
    const sunk = seated(at(760), true);
    expect(sunk.body.on).toBe(sunk.world.floor);
    expect(sunk.body.state).toBe('idle');
  });

  it('stays seated on a card that leaves at the top', () => {
    const max = seated({ surfaces: [card('a', 20, 30, 300)] }, true);
    expect(max.body.state).toBe('sit');
  });
});

describe('living on his own', () => {
  const live = (
    max: Setup,
    seconds: number,
    check: () => void = () => undefined,
  ) => {
    const seen = new Set<string>();
    run(max, seconds, () => {
      seen.add(max.body.state);
      check();
      return false;
    });
    return seen;
  };

  it('does everything, and faces the customer when still', () => {
    const max = setUp(DEMO, {
      size: 110,
      settings: { sitWeight: 45, restMin: 1, restMax: 3 },
    });
    let since = 0;
    const seen = live(max, 900, () => {
      since = max.body.free && !max.brain.goal ? since + TICK : 0;
      if (since > 0.6) expect(max.body.turn).toBe(0);
    });
    expect([...seen].sort()).toEqual(
      ['air', 'crouch', 'idle', 'land', 'push', 'sit', 'walk'].sort(),
    );
  });

  describe.each([
    ['phone', grid(0), 80],
    ['scrolled phone', grid(130), 80],
    ['desktop', DEMO, 110],
  ] as const)('in a hurry, as he starts out: %s', (_, measured, size) => {
    it('never sits, hardly stands, and often runs across the floor', () => {
      const max = setUp(measured, { size });
      const { body, brain, world } = max;
      run(max, 5, () => body.on != null);
      let waiting = 0;
      let longest = 0;
      let crossings = 0;
      let from: number | null = null;
      const seen = live(max, 300, () => {
        waiting = body.free && !brain.goal ? waiting + TICK : 0;
        longest = Math.max(longest, waiting);
        const running =
          body.on === world.floor && body.state === 'walk' && body.run > 0.5;
        if (running) from ??= body.x;
        else if (from != null) {
          if (Math.abs(body.x - from) > 1.5 * size) crossings += 1;
          from = null;
        }
      });
      expect(seen).not.toContain('sit');
      expect(seen).toContain('air');
      expect(longest).toBeLessThan(STARTING_SETTINGS.restMax + 0.1);
      // At least one every 15 seconds.
      expect(crossings).toBeGreaterThan(20);
    });
  });

  it('comes down from a short card to run, but not from a long one', () => {
    const settings = { sitWeight: 0, strollWeight: 0, jumpWeight: 0 };
    const onCard = (width: number) => {
      const max = setUp(
        { ...DEMO, surfaces: [card('a', 100, 500, width)] },
        { settings },
      );
      place(max, max.surface('a'), 150);
      return max;
    };
    const short = onCard(160);
    expect(run(short, 5, () => short.body.on === short.world.floor)).toBe(true);
    expect(run(short, 5, () => short.body.run > 0.8)).toBe(true);
    const long = onCard(700);
    expect(run(long, 10, () => long.body.on !== long.surface('a'))).toBe(false);
  });

  it('does not do the same thing twice in a row', () => {
    const max = setUp(DEMO, {
      size: 110,
      settings: {
        sitWeight: 50,
        strollWeight: 50,
        jumpWeight: 0,
        runWeight: 0,
      },
    });
    place(max, max.surface('c1'), 80);
    const done: string[] = [];
    let before = '';
    live(max, 60, () => {
      const { state } = max.body;
      if (state !== before && (state === 'sit' || state === 'walk'))
        done.push(state);
      before = state;
    });
    expect(done.length).toBeGreaterThan(10);
    done.slice(1).forEach((what, i) => expect(what).not.toBe(done[i]));
  });

  it('starts nothing new when tired, until he is not', () => {
    const max = setUp(DEMO, { size: 110 });
    run(max, 10);
    max.brain.tired = true;
    expect(run(max, 15, () => max.brain.resting)).toBe(true);
    expect(run(max, 60, () => !max.brain.resting)).toBe(false);
    max.brain.tired = false;
    expect(run(max, 2, () => !max.brain.resting)).toBe(true);
  });

  it.each([0, 40, 90, 130, 170, 210, 250])(
    'never rests in front of a price (page scrolled by %i)',
    (scroll) => {
      const max = setUp(grid(scroll));
      let rested = 0;
      live(max, 300, () => {
        const { body, brain, world } = max;
        if (!body.free || brain.goal || body.time < 2 * TICK) return;
        rested += 1;
        expect(world.canRest(body.on, body.x)).toBe(true);
        if (body.state === 'sit') {
          expect(world.canSit(body.on, body.x)).toBe(true);
        }
      });
      expect(rested).toBeGreaterThan(1000);
    },
  );

  it('moves off a price that comes up behind him', () => {
    const max = setUp({ ...DEMO, surfaces: [] }, { settings: PATIENT });
    place(max, max.world.floor, 480);
    const price = { left: 440, right: 520, top: 600, bottom: 620 };
    max.world.update({ ...DEMO, surfaces: [], avoid: [price] });
    expect(max.brain.resting).toBe(false);
    expect(run(max, 10, () => max.brain.resting)).toBe(true);
    expect(Math.abs(max.body.x - 480)).toBeGreaterThan(40 + 25);
  });

  it('is not resting when something moved under him in his sleep', () => {
    const at = (left: number, top: number, avoid: Area[] = []): Measured => ({
      ...DEMO,
      surfaces: [card('a', left, top, 300)],
      avoid,
    });
    const max = setUp(at(100, 400), { settings: LAZY });
    place(max, max.surface('a'), 250);
    max.body.sit();
    expect(max.brain.resting).toBe(true);
    const button = { left: 230, right: 250, top: 425, bottom: 445 };
    [at(100, 420), at(90, 420), at(90, 420, [button])].forEach((next) => {
      max.world.update(next);
      expect(max.brain.resting).toBe(false);
      expect(run(max, 1, () => max.brain.resting)).toBe(true);
    });
    expect(max.body.state).toBe('idle');
    expect([max.body.x, max.body.y]).toEqual([240, 420]);
    max.world.update({ ...DEMO, surfaces: [] });
    expect(max.brain.resting).toBe(false);
  });

  it('leaves when every place covers something, and comes back', () => {
    const everywhere = { left: 0, right: 960, top: 0, bottom: 656 };
    const max = setUp(DEMO, { size: 110, settings: PATIENT });
    place(max, max.surface('c3'), 600);
    max.world.update({ ...DEMO, avoid: [everywhere] });
    expect(run(max, 10, () => max.brain.resting)).toBe(true);
    expect(max.body.state).toBe('away');
    max.world.update(DEMO);
    expect(run(max, 10, () => max.body.on != null)).toBe(true);
  });

  it('does something else when he can not do what he thought of', () => {
    // On the floor he can never sit, and here is nowhere to jump to.
    const max = setUp(
      { ...DEMO, surfaces: [] },
      { size: 110, settings: { sitWeight: 100, jumpWeight: 100 } },
    );
    place(max, max.world.floor, 480);
    let since = 0;
    let longest = 0;
    live(max, 300, () => {
      since = max.body.free ? since + TICK : 0;
      longest = Math.max(longest, since);
    });
    expect(longest).toBeLessThan(STARTING_SETTINGS.restMax + 0.5);
  });

  it('only stands around when every weight is 0', () => {
    const max = setUp(DEMO, {
      size: 110,
      settings: { sitWeight: 0, strollWeight: 0, jumpWeight: 0, runWeight: 0 },
    });
    run(max, 5, () => max.body.state === 'idle');
    expect([...live(max, 60)]).toEqual(['idle']);
  });

  describe.each(['min', 'max'] as const)(
    'with every setting at its %s',
    (end) => {
      const settings = atEnd(end);
      const active =
        end === 'min'
          ? { sitWeight: 20, strollWeight: 40, jumpWeight: 40 }
          : {};

      it.each([
        ['phone', 'heightPhone', grid(0)],
        ['scrolled phone', 'heightPhone', grid(130)],
        ['desktop', 'heightDesktop', DEMO],
      ] as const)(
        'still lands and never gets stuck: %s',
        (_, height, measured) => {
          const max = setUp(measured, {
            size: settings[height],
            settings: { ...settings, ...active },
          });
          const { body, brain } = max;
          let busy = 0;
          let longest = 0;
          let landings = 0;
          live(max, 1800, () => {
            const settled = body.free && !brain.goal;
            busy = settled || body.state === 'away' ? 0 : busy + TICK;
            longest = Math.max(longest, busy);
            if (body.state === 'land' && body.time <= TICK) landings += 1;
            expect(body.y).toBeLessThan(measured.floor + 400);
          });
          expect(landings).toBeGreaterThan(0);
          expect(longest).toBeLessThan(45);

          // And he can be thrown.
          brain.grab(body.x, body.y - 20, 0);
          brain.dragTo(body.x + 200, 100, 50);
          brain.release(60);
          expect(run(max, 20, () => body.on != null)).toBe(true);
        },
      );
    },
  );
});
