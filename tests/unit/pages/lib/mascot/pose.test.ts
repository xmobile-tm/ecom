import { Body } from '@/pages/lib/mascot/body';
import { Brain } from '@/pages/lib/mascot/brain';
import {
  GROUND,
  MIDDLE,
  Pose,
  SOLE,
  TALL,
  headsAt,
  lowest,
  onLeg,
  stride,
} from '@/pages/lib/mascot/pose';
import {
  SETTING_ROWS,
  STARTING_SETTINGS,
  type MascotSettings,
} from '@/pages/lib/mascot/settings';
import {
  SEATED_BOOTS_HALF,
  SEATED_DROP,
  World,
} from '@/pages/lib/mascot/world';
import { describe, expect, it } from 'vitest';

const SIZE = 100;
const FRAME = 1 / 60;

function setup(settings: MascotSettings = { ...STARTING_SETTINGS }) {
  const world = new World(SIZE);
  world.update({
    width: 1200,
    floor: 700,
    ceiling: 60,
    surfaces: [
      { id: 'low', left: 100, right: 400, top: 500 },
      { id: 'high', left: 500, right: 900, top: 330 },
    ],
  });
  const body = new Body(world, settings, stride);
  const pose = new Pose(body);
  const run = (seconds: number, look: () => void = () => {}) => {
    for (let t = 0; t < seconds; t += FRAME) {
      body.step(FRAME / 2);
      body.step(FRAME / 2);
      pose.update(FRAME);
      look();
    }
  };
  /** Dropped onto the floor, and up again. */
  const standAt = (x: number) => {
    body.dropIn(world.floor, x);
    run(4);
    expect(body.state).toBe('idle');
  };
  return { world, body, pose, run, standAt };
}

/** Every number in the pose, so that none can be forgotten. */
function numbersOf(value: unknown, path = ''): [string, number][] {
  if (typeof value === 'number') return [[path, value]];
  if (value == null || typeof value !== 'object') return [];
  return Object.entries(value).flatMap(([key, inner]) =>
    key === 'body' || key === 'surface' || key === 'below'
      ? []
      : numbersOf(inner, `${path}.${key}`),
  );
}

/** The boot that carries him: which leg, which point, and where on screen. */
function planted({ body, pose }: { body: Body; pose: Pose }) {
  const leg = lowest(pose.legs[0]) >= lowest(pose.legs[1]) ? 0 : 1;
  const feet = SOLE.map((point) => onLeg(point, pose.legs[leg]));
  const point = feet.reduce(
    (best, [, y], i) => (y > feet[best][1] ? i : best),
    0,
  );
  const xs = feet.map(
    ([x]) =>
      body.x +
      ((Math.sign(pose.yaw) * (x - MIDDLE)) / TALL) * SIZE * pose.squash.x,
  );
  return { leg, point, xs };
}

describe('walking', () => {
  it.each([
    ['walking', 640, false],
    ['walking left', 160, false],
    ['running', 1150, true],
  ])('keeps the planted boot in place when %s', (_, target, hurry) => {
    const stage = setup();
    const { body, pose, run, standAt } = stage;
    standAt(hurry ? 60 : 400);
    body.walkTo(target, hurry);
    run(1.4);
    expect(body.swing).toBe(1);
    expect(body.run).toBeCloseTo(hurry ? 1 : 0, 1);

    let before = planted(stage);
    let slid = 0;
    let walked = 0;
    let from = body.x;
    run(0.6, () => {
      const now = planted(stage);
      if (now.leg === before.leg)
        slid += now.xs[now.point] - before.xs[now.point];
      walked += Math.abs(body.x - from);
      from = body.x;
      before = now;
    });
    expect(pose.yaw).toBeCloseTo(Math.sign(target - 400) || 1, 5);
    expect(walked).toBeGreaterThan(0.25 * SIZE);
    expect(Math.abs(slid) / walked).toBeLessThan(0.03);
  });

  it('travels further in a running step than in a walking one', () => {
    const steps = [0, 0.25, 0.5, 0.75, 1].map(stride);
    expect(steps[0]).toBeGreaterThan(0.3);
    expect([...steps].sort((a, b) => a - b)).toEqual(steps);
  });

  it('keeps the lowest boot on the ground, except in the air of a run', () => {
    const { body, pose, run, standAt } = setup();
    standAt(200);
    const height = () =>
      GROUND - Math.max(...pose.legs.map(lowest)) - pose.down;
    const check = () => {
      expect(height()).toBeGreaterThanOrEqual(-1e-6);
      expect(height()).toBeLessThanOrEqual(10 * body.run * body.swing + 1e-6);
    };
    run(1, check);
    body.walkTo(330);
    run(3, check);
    body.walkTo(1100, true);
    run(8, check);
    expect(body.state).toBe('idle');
    expect(height()).toBeCloseTo(0, 5);
  });
});

describe('poses', () => {
  it('sits on the edge with the boots below it', () => {
    const { world, body, pose, run } = setup();
    body.dropIn(world.surfaces[1], 250);
    run(4);
    body.sit();
    run(1);
    // As long as his legs dangle, within what `canSit` keeps free.
    run(20, () => {
      expect(body.state).toBe('sit');
      pose.legs.forEach((leg) => {
        const below = lowest(leg) + pose.down - GROUND;
        expect(below / TALL).toBeGreaterThan(0.12);
        expect(below / TALL).toBeLessThan(SEATED_DROP);
        SOLE.forEach((point) => {
          const aside = Math.abs(onLeg(point, leg)[0] - MIDDLE);
          expect(aside / TALL).toBeLessThan(SEATED_BOOTS_HALF);
        });
      });
    });
    body.stand();
    run(1);
    expect(Math.max(...pose.legs.map(lowest)) + pose.down).toBeCloseTo(
      GROUND,
      1,
    );
  });

  it('trails behind the finger, the legs a bit later', () => {
    const { body, pose, run, standAt } = setup();
    standAt(300);
    let [x, ms] = [300, 0];
    const drag = (speed: number, seconds: number) =>
      run(seconds, () => {
        x += speed * SIZE * FRAME;
        ms += FRAME * 1000;
        body.dragTo(x, 400, ms);
      });
    body.grab(300, 620, 0);
    drag(0, 0.5);
    expect(Math.abs(pose.hang)).toBeLessThan(1);
    const still = pose.legs[0].hip;
    drag(5, 0.12);
    // Dragged to the right, he swings out to the left.
    expect(pose.hang).toBeGreaterThan(5);
    // The legs are still further forward than the body.
    expect(pose.legs[0].hip).toBeLessThan(still);
    expect(pose.face.surprised).toBe(true);
    drag(-5, 0.6);
    expect(pose.hang).toBeLessThan(-5);
    body.release(ms);
    run(0.05);
    expect(pose.face.surprised).toBe(true);
    run(4);
    expect(pose.hang).toBeCloseTo(0, 1);
    expect(pose.face.surprised).toBe(false);
  });

  it('squashes, shuts his eyes and kicks up dust when he lands', () => {
    const { world, body, pose, run } = setup();
    body.dropIn(world.floor, 300);
    let [squashed, shut, dust] = [1, 1, 0];
    run(3, () => {
      if (body.state === 'air') expect(pose.puffs).toHaveLength(0);
      if (body.state !== 'land') return;
      squashed = Math.min(squashed, pose.squash.y);
      shut = Math.min(shut, pose.face.open);
      dust = Math.max(dust, pose.puffs.length);
    });
    expect(squashed).toBeLessThan(0.95);
    expect(shut).toBeLessThan(0.2);
    expect(dust).toBe(8);
    expect(pose.puffs).toHaveLength(0);
    expect(pose.squash.y).toBeCloseTo(1, 2);
  });

  it('blinks now and then while standing', () => {
    const { pose, run, standAt } = setup();
    standAt(300);
    let shut = 0;
    let frames = 0;
    run(12, () => {
      frames += 1;
      if (pose.face.open < 0.5) shut += 1;
    });
    expect(shut).toBeGreaterThan(5);
    expect(shut / frames).toBeLessThan(0.1);
  });

  it('is never see-through while turning', () => {
    for (let yaw = -1; yaw <= 1; yaw += 0.05)
      expect(Math.max(...headsAt(yaw).map((h) => h.opacity))).toBe(1);
  });

  it('uses the right head for each side', () => {
    const shown = (yaw: number) =>
      headsAt(yaw)
        .filter(({ opacity }) => opacity > 0)
        .map(({ part }) => part);
    expect(shown(-1)).toEqual(['headLeft']);
    expect(shown(0)).toEqual(['headFront']);
    expect(shown(1)).toEqual(['headRight']);
  });
});

describe('with every setting at its limit', () => {
  it.each(['min', 'max'] as const)('stays finite at the %s', (limit) => {
    const settings = Object.fromEntries(
      SETTING_ROWS.map((row) => [row.key, row[limit]]),
    ) as MascotSettings;
    // The weights at zero would leave him standing.
    settings.jumpWeight = 50;
    settings.strollWeight = 50;
    settings.restMin = 1;
    settings.restMax = 2;
    const { world, body, pose } = setup(settings);
    let seed = 1;
    const random = () => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    };
    const brain = new Brain(body, random);
    const seen = new Set<string>();
    for (let i = 0; i < 60 * 60; i += 1) {
      // Frames of all lengths, none and very long ones included.
      const seconds = [0, 1 / 120, 1 / 60, 0.05, 2][i % 5];
      brain.advance(seconds);
      if (i % 900 === 600) brain.grab(body.x, body.y - 50, i * 16);
      if (body.state === 'dragged')
        brain.dragTo(body.x + 40, body.y - 60, i * 16);
      if (i % 900 === 640) brain.release(i * 16);
      pose.update(seconds);
      seen.add(body.state);
      numbersOf(pose).forEach(([path, value]) => {
        if (!Number.isFinite(value) || Math.abs(value) > 5000)
          throw new Error(`${path} is ${value} (${body.state}, frame ${i})`);
      });
    }
    expect(seen).toContain('air');
    expect(seen).toContain('land');
    expect(seen).toContain('dragged');
    expect(world.has(world.floor)).toBe(true);
  });
});
