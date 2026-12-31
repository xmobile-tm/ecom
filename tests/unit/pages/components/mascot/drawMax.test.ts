import { MaxPainter } from '@/pages/components/mascot/drawMax';
import { Body } from '@/pages/lib/mascot/body';
import { Pose, stride } from '@/pages/lib/mascot/pose';
import { STARTING_SETTINGS } from '@/pages/lib/mascot/settings';
import { PARTS, type PartName } from '@/pages/lib/mascot/sheet';
import { World } from '@/pages/lib/mascot/world';
import { statSync } from 'fs';
import path from 'path';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const SHEET = path.resolve('public/mascot/max.webp');

type Matrix = [number, number, number, number, number, number];
interface Drawn {
  part: PartName;
  matrix: Matrix;
  opacity: number;
}

const times = (m: Matrix, n: Matrix): Matrix => [
  m[0] * n[0] + m[2] * n[1],
  m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3],
  m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4],
  m[1] * n[4] + m[3] * n[5] + m[5],
];

/** A canvas that only remembers which part was drawn, and in which space. */
function fakeCanvas(drawn: Drawn[] = []) {
  let matrix: Matrix = [1, 0, 0, 1, 0, 0];
  const saved: Matrix[] = [];
  const known: Record<string, unknown> = {
    globalAlpha: 1,
    save: () => saved.push(matrix),
    restore: () => {
      matrix = saved.pop()!;
    },
    setTransform: (...m: Matrix) => {
      matrix = m;
    },
    translate: (x: number, y: number) => {
      matrix = times(matrix, [1, 0, 0, 1, x, y]);
    },
    scale: (x: number, y: number) => {
      matrix = times(matrix, [x, 0, 0, y, 0, 0]);
    },
    rotate: (a: number) => {
      matrix = times(matrix, [
        Math.cos(a),
        Math.sin(a),
        -Math.sin(a),
        Math.cos(a),
        0,
        0,
      ]);
    },
    createLinearGradient: () => ({ addColorStop: () => {} }),
    drawImage: (_: unknown, ...at: number[]) => {
      const name = (Object.keys(PARTS) as PartName[]).find((key) =>
        PARTS[key].slice(4).every((value, i) => value === at[i]),
      );
      if (name)
        drawn.push({
          part: name,
          matrix,
          opacity: known.globalAlpha as number,
        });
    },
  };
  const ctx = new Proxy(known, {
    get: (target, key: string) => target[key] ?? (() => {}),
  });
  return { width: 0, height: 0, style: {}, getContext: () => ctx, saved };
}

function setup() {
  const world = new World(100);
  world.update({ width: 1000, floor: 600, ceiling: 0, surfaces: [] });
  const body = new Body(world, { ...STARTING_SETTINGS }, stride);
  const pose = new Pose(body);
  const drawn: Drawn[] = [];
  const canvas = fakeCanvas(drawn);
  const painter = new MaxPainter(
    canvas as unknown as HTMLCanvasElement,
    {} as CanvasImageSource,
    100,
    2.625,
  );
  const frame = () => {
    body.step();
    body.step();
    pose.update(1 / 60);
    drawn.length = 0;
    painter.draw(pose);
    return drawn;
  };
  return { world, body, canvas, frame };
}

const mirrored = ([a, b, c, d]: Matrix) => a * d - b * c < 0;

beforeEach(() => {
  vi.stubGlobal('document', { createElement: () => fakeCanvas() });
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('drawing Max', () => {
  it('mirrors the body when he faces left, but never the head', () => {
    const { world, body, canvas, frame } = setup();
    body.dropIn(world.floor, 500);
    for (let i = 0; i < 240; i += 1) frame();
    const seen = new Set<string>();
    const walk = (x: number) => {
      body.walkTo(x);
      for (let i = 0; i < 150; i += 1) {
        const parts = frame();
        const heads = parts.filter(({ part }) => part.startsWith('head'));
        expect(heads.length).toBeGreaterThan(0);
        heads.forEach(({ part, matrix }) => {
          expect(mirrored(matrix)).toBe(false);
          seen.add(part);
        });
        const torso = parts.find(({ part }) => part === 'torsoSide');
        if (torso) expect(mirrored(torso.matrix)).toBe(body.yaw < 0);
      }
    };
    walk(200);
    walk(800);
    expect([...seen].sort()).toEqual(['headFront', 'headLeft', 'headRight']);
    expect(canvas.saved).toHaveLength(0);
  });

  it('puts the canvas on whole screen pixels, around him', () => {
    const { world, body, canvas, frame } = setup();
    body.dropIn(world.floor, 500);
    for (let i = 0; i < 240; i += 1) frame();
    const { transform } = canvas.style as { transform: string };
    const [x, y] = transform.match(/-?[\d.]+/g)!.map(Number);
    expect((x * 2.625) % 1).toBeCloseTo(0, 5);
    expect(x).toBeLessThan(body.x);
    expect(x + canvas.width / 2.625).toBeGreaterThan(body.x);
    expect(y).toBeLessThan(body.y - 100);
    expect(y + canvas.height / 2.625).toBeGreaterThan(body.y);
  });

  it('draws nothing while he is away', () => {
    const { frame } = setup();
    expect(frame()).toHaveLength(0);
  });
});

describe('the parts sheet', () => {
  it('is small, see-through and holds every part', async () => {
    const { width, height, hasAlpha } = await sharp(SHEET).metadata();
    // He may be 100 KB in all, his code included.
    expect(statSync(SHEET).size).toBeLessThan(50 * 1024);
    expect(hasAlpha).toBe(true);
    Object.values(PARTS).forEach(([x, y, w, h]) => {
      expect(x + w).toBeLessThanOrEqual(width!);
      expect(y + h).toBeLessThanOrEqual(height!);
    });
  });
});
