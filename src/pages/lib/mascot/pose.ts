import { TICK, type Body } from '@/pages/lib/mascot/body';
import type { PartName } from '@/pages/lib/mascot/sheet';
import { clamp, mix, type Surface } from '@/pages/lib/mascot/world';

/*
 * The puppet: which joint is at which angle.
 *
 * Lengths are in the pixels of the picture he was cut from, with y growing
 * downwards; he is `TALL` of them. Angles are in degrees. A positive angle
 * moves the lower end of a limb to the left, which is backwards, as the
 * puppet faces right. The drawing mirrors the body (never the head) when he
 * faces left. Of each pair of limbs, 0 is the near one and 1 the far one.
 */

type Point = readonly [number, number];
export type Pair<T> = [T, T];

export const TALL = 516;
export const GROUND = 615;
/** Where he is mirrored around. */
export const MIDDLE = 502;
export const NECK: Point = [502, 352];
export const HIP: Point = [487, 455];
export const KNEE: Point = [481, 514];
export const UPPER_ARM = 52;

/** Along the underside of the boot, from heel to toe. */
export const SOLE: readonly Point[] = [
  [446, 609],
  [463, 614],
  [480, 615],
  [498, 614.5],
  [516, 609],
];

/** How far he comes down to sit on the edge, and how short his thighs get. */
const SIT_DOWN = 151;
const SIT_THIGH = 37;

export interface Leg {
  hip: number;
  knee: number;
  /** How much shorter the thigh is, which lifts the lower leg. */
  up: number;
}

export interface Arm {
  shoulder: number;
  /** Positive bends the forearm forwards. */
  elbow: number;
}

/** Turns a point around another one. */
export function turnAround(
  [x, y]: Point,
  [cx, cy]: Point,
  degrees: number,
): [number, number] {
  const angle = (degrees * Math.PI) / 180;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return [
    cx + (x - cx) * cos - (y - cy) * sin,
    cy + (x - cx) * sin + (y - cy) * cos,
  ];
}

/** Where a point of the lower leg ends up when the leg is bent like this. */
export function onLeg(point: Point, { hip, knee, up }: Leg): [number, number] {
  const [x, y] = turnAround(point, KNEE, knee);
  return turnAround([x, y - up], HIP, hip);
}

/** Height of the lowest point of the boot. */
export const lowest = (leg: Leg) =>
  Math.max(...SOLE.map((point) => onLeg(point, leg)[1]));

/* ---------- Walking ---------- */

/** Forwards in a soft swing, back in a straight line like the ground does. */
function swingWave(phase: number) {
  const turns = phase / (2 * Math.PI) + 0.25;
  const part = (turns - Math.floor(turns)) * 2;
  return part < 1 ? Math.sin(phase) : 3 - 2 * part;
}

/**
 * One leg somewhere in the walking cycle, for a blend from walking (0) to
 * running (1). The boot is on the ground while cos(phase) is below 0. The
 * numbers are chosen so that it then moves back at an even speed, and so that
 * the other boot clears the ground.
 */
export function gait(phase: number, run: number, swing = 1): Leg {
  const wave = swingWave(phase);
  const bend = Math.max(0, Math.cos(phase));
  return {
    hip: -mix(25 * wave + 5, 42 * wave + 8, run) * swing,
    knee: mix(42 * bend + 2, 72 * bend + 8, run) * swing,
    up: 10 * bend * swing,
  };
}

/** How far one cycle carries him: as far as the planted boot moves back. */
function measureStride(run: number) {
  const steps = 120;
  let sum = 0;
  for (let i = 0; i < steps; i += 1) {
    const phase = Math.PI * (0.5 + i / steps);
    const leg = gait(phase, run);
    const next = gait(phase + Math.PI / steps, run);
    const touching = SOLE.reduce((a, b) =>
      onLeg(b, leg)[1] > onLeg(a, leg)[1] ? b : a,
    );
    sum += onLeg(touching, leg)[0] - onLeg(touching, next)[0];
  }
  return (2 * sum) / TALL;
}

const STRIDES = Array.from({ length: 11 }, (_, i) => measureStride(i / 10));

/** What `Body` needs: body heights travelled in two steps, without sliding. */
export function stride(run: number) {
  const at = clamp(run, 0, 1) * 10;
  const i = Math.min(Math.floor(at), 9);
  return mix(STRIDES[i], STRIDES[i + 1], at - i);
}

/* ---------- Poses ---------- */

/** Hip and knee of each leg, then shoulder and elbow of each arm, then lean. */
type Side = [
  ...near: Pair<number>,
  ...far: Pair<number>,
  ...nearArm: Pair<number>,
  ...farArm: Pair<number>,
  lean: number,
];
/** Hip, knee, shoulder and elbow, outwards and the same left and right. */
type Front = [number, number, number, number];
type Angles = [...Side, ...Front];

/** Added to how he stands: turned first, then facing the customer. */
const POSES = {
  stand: [0, 0, 0, 0, 0, 0, 0, 0, 0, /**/ 0, 0, 0, 0],
  crouch: [-16, 16, -16, 16, 52, 18, 40, 18, 10, /**/ 5, -5, 30, 10],
  push: [6, 0, 14, 0, -120, 10, -135, 10, 6, /**/ 2, 0, 100, 0],
  rise: [-52, 78, 8, 46, -128, 16, -146, 16, 8, /**/ 8, -8, 100, 0],
  fall: [-22, 14, 4, 12, 112, 28, -118, 20, -5, /**/ 9, -4, 96, -14],
  land: [-22, 22, -22, 22, 38, 30, -46, 30, 13, /**/ 7, -7, 34, 12],
  hang: [-8, 14, 6, 12, 40, 20, -46, 20, 0, /**/ 6, 0, 46, -6],
} satisfies Record<string, Angles>;

type PoseName = keyof typeof POSES;

/** Which limb of the pair is on which side when he faces the customer. */
const OUT: Pair<number> = [1, -1];
const REST_SIDE: Pair<Arm> = [
  { shoulder: 14, elbow: 16 },
  { shoulder: -8, elbow: -4 },
];
const REST_FRONT: Arm = { shoulder: 22, elbow: 21 };
const SIT_ARM: Arm = { shoulder: 40, elbow: 60 };

/** Longest pause that is animated, in seconds. */
const MAX_STEP = 0.1;

const near = (from: number, to: number, rate: number, dt: number) =>
  mix(from, to, 1 - Math.exp(-rate * dt));

/** A little cloud of dust, on the surface it was kicked up from. */
export interface Puff {
  /** From his feet when it started, and how far it goes, in body heights. */
  reach: number;
  rise: number;
  /** 0 when new, 1 when gone. */
  age: number;
  surface: Surface;
  /** Distance from the left end of the surface. */
  from: number;
}

const PUFF_TIME = 0.42;

// Around the middle of a turn both are solid, so he is never see-through.
export const sideOpacity = (yaw: number) => clamp(Math.abs(yaw) * 2.2, 0, 1);
export const frontOpacity = (yaw: number) =>
  clamp((1 - Math.abs(yaw)) * 2.2, 0, 1);

/** Which heads to draw, back to front. Never mirrored: the hat is lopsided. */
export function headsAt(yaw: number): { part: PartName; opacity: number }[] {
  return [
    { part: yaw < 0 ? 'headLeft' : 'headRight', opacity: sideOpacity(yaw) },
    { part: 'headFront', opacity: frontOpacity(yaw) },
  ];
}

/**
 * Turns what `Body` does into something to draw, gliding from pose to pose.
 * Call `update` once a frame, after `Brain.advance`, then draw.
 */
export class Pose {
  /** Copied from the body, from -1 (left) to 1 (right). */
  yaw = 0;

  legs: Pair<Leg> = [
    { hip: 0, knee: 0, up: 0 },
    { hip: 0, knee: 0, up: 0 },
  ];

  arms: Pair<Arm> = [{ ...REST_FRONT }, { ...REST_FRONT }];

  /** How far the figure is moved down to put his lowest boot on the ground. */
  down = 0;

  /** Width and height when squashed or stretched; 1 is normal. */
  squash = { x: 1, y: 1 };

  /** Turned around the neck. On the screen: never mirrored. */
  head = { x: 0, y: 0, angle: 0 };

  /** Body and legs swinging from the neck, on the screen: never mirrored. */
  hang = 0;

  /** Eyes and mouth. `x` is on the screen: never mirrored. */
  face = { x: 0, y: 0, open: 1, size: 1, surprised: false };

  /** On the surface below. `below`: distance to it, in body heights. */
  shadow = { below: 0, size: 1 };

  puffs: Puff[] = [];

  private angles: number[] = [...POSES.stand];

  private clock = 0;

  /** 1 = deep in his knees, below 0 = stretched. A spring. */
  private crouch = 0;

  private crouchSpeed = 0;

  private air = 0;

  private sit = 0;

  private eye = 0;

  private hangSpeed = 0;

  /** The legs swing on their own, a bit later. */
  private legHang = 0;

  private legHangSpeed = 0;

  private pull = 0;

  private lastX = 0;

  private lastState: Body['state'] = 'away';

  readonly body: Body;

  constructor(body: Body) {
    this.body = body;
    this.update(0);
  }

  /** Moves the animation on by real time. */
  update(seconds: number) {
    const { body } = this;
    const time = clamp(seconds, 0, MAX_STEP);
    if (body.state === 'away') this.settle();
    this.notice(time);
    const steps = Math.ceil(time / TICK);
    for (let i = 0; i < steps; i += 1) this.step(time / steps);
    this.arrange();
    this.lastState = body.state;
    this.lastX = body.x;
  }

  /** Off the screen: forget the last movement. */
  private settle() {
    this.angles = [...POSES.stand];
    this.crouch = 0;
    this.crouchSpeed = 0;
    this.air = 0;
    this.sit = 0;
    this.eye = 0;
    this.hang = 0;
    this.hangSpeed = 0;
    this.legHang = 0;
    this.legHangSpeed = 0;
    this.pull = 0;
    this.puffs = [];
  }

  /** Reacts to what happened since the last frame. */
  private notice(time: number) {
    const { body, lastState } = this;
    const { state, world, hit } = body;
    this.puffs.forEach((puff) => {
      puff.age += time / PUFF_TIME;
    });
    this.puffs = this.puffs.filter(
      ({ age, surface }) => age < 1 && world.has(surface),
    );
    if (state === 'land' && lastState !== 'land') {
      this.crouchSpeed += 9 * hit;
      if (body.on) this.puff(body.on, body.x, hit > 0.6 ? 8 : 4, 0.7 + hit);
    }
    const jumped = lastState === 'crouch' || lastState === 'push';
    if (state === 'air' && jumped) {
      const under = this.under(this.lastX);
      if (under) this.puff(under, this.lastX, 4, 0.8);
    }
    const speed =
      state === 'dragged' && lastState === 'dragged' && time > 0
        ? (body.x - this.lastX) / time / world.size
        : 0;
    this.pull = near(this.pull, speed, 22, time);
  }

  private puff(surface: Surface, x: number, count: number, strength: number) {
    for (let i = 0; i < count; i += 1) {
      this.puffs.push({
        reach: (i % 2 ? 1 : -1) * (0.13 + i * 0.045) * strength,
        rise: 0.04 + i * 0.018,
        age: 0,
        surface,
        from: x - surface.left,
      });
    }
  }

  /** The first surface under his feet. */
  private under(x: number) {
    const { world, y } = this.body;
    return world.surfaces
      .filter(({ left, right, top }) => top >= y - 1 && x >= left && x <= right)
      .reduce<Surface | null>(
        (best, surface) => (best && best.top <= surface.top ? best : surface),
        null,
      );
  }

  /** How long the current landing takes, in seconds. */
  private get landTime() {
    const { landTimeMin, landTimeMax } = this.body.settings;
    return mix(landTimeMin, landTimeMax, this.body.hit);
  }

  /** The pose to glide to, how fast, and how deep in his knees he should be. */
  private aim(): [PoseName, number, number] {
    const { state, time, hit, vy, jump, settings, world } = this.body;
    if (state === 'crouch') return ['crouch', 16, 0.8];
    if (state === 'push') return ['push', 34, -0.25];
    if (state === 'dragged') return ['hang', 13, -0.08];
    if (state === 'land')
      return time < 0.45 * this.landTime
        ? ['land', 26, 0.95 * hit]
        : ['stand', 26, 0];
    if (state === 'air') {
      // Thrown or dropped: nothing to push off from, so he only falls.
      const rising = jump && vy < 0.1 * settings.gravity * world.size;
      return [rising ? 'rise' : 'fall', 13, vy > 0 ? -0.12 : -0.06];
    }
    return ['stand', 16, 0];
  }

  private step(dt: number) {
    const { state, face } = this.body;
    const flying = state === 'air' || state === 'dragged';
    this.clock += dt;
    const [name, rate, deep] = this.aim();
    this.angles = this.angles.map((angle, i) =>
      near(angle, POSES[name][i], rate, dt),
    );
    this.crouchSpeed +=
      ((deep - this.crouch) * 620 - this.crouchSpeed * 34) * dt;
    this.crouch = clamp(this.crouch + this.crouchSpeed * dt, -0.3, 1.1);
    this.air = near(this.air, flying ? 1 : 0, flying ? 14 : 40, dt);
    this.sit = near(this.sit, state === 'sit' ? 1 : 0, flying ? 30 : 11, dt);
    this.eye = near(this.eye, face, 16, dt);

    const trail = state === 'dragged' ? clamp(this.pull * 6, -42, 42) : 0;
    this.hangSpeed += ((trail - this.hang) * 110 - this.hangSpeed * 10) * dt;
    this.hang += this.hangSpeed * dt;
    this.legHangSpeed +=
      ((this.hang - this.legHang) * 90 - this.legHangSpeed * 9) * dt;
    this.legHang += this.legHangSpeed * dt;
    // On his feet there is nothing to swing.
    if (!flying) {
      this.hang = near(this.hang, 0, 30, dt);
      this.legHang = near(this.legHang, 0, 30, dt);
    }
  }

  /** Works out everything that is drawn from the eased values. */
  private arrange() {
    const { body, clock, crouch, air, sit, angles } = this;
    const { swing, run, phase, state } = body;
    this.yaw = body.yaw;
    const turned = Math.abs(this.yaw);
    const facing = this.yaw < 0 ? -1 : 1;
    const middle = Math.sin(Math.PI * turned);
    const breath = Math.sin(clock * 2.2) * (1 - swing) * (1 - air);
    const [, , , , , , , , lean, hipOut, kneeOut, shoulderOut, elbowOut] =
      angles;
    // The legs lag behind the body, by as much as looks loose but not broken.
    const loose = clamp(this.legHang - this.hang, -35, 35) * facing;

    this.legs = [0, 1].map((i): Leg => {
      const step = gait(phase + i * Math.PI, run, swing);
      const dangle = 8 * Math.sin(clock * 1.7 + i * 2.4);
      return {
        hip: mix(
          step.hip + mix(hipOut * OUT[i], angles[i * 2], turned) + loose * 0.6,
          3 * OUT[i],
          sit,
        ),
        knee: mix(
          step.knee +
            mix(kneeOut * OUT[i], angles[i * 2 + 1], turned) +
            loose * 0.4,
          dangle,
          sit,
        ),
        up: mix(step.up + 34 * Math.max(0, crouch), SIT_THIGH, sit),
      };
    }) as Pair<Leg>;

    this.arms = [0, 1].map((i): Arm => {
      const side = REST_SIDE[i];
      const still = 1 - swing;
      const shoulder =
        Math.sin(phase + i * Math.PI) * mix(24, 42, run) * swing +
        mix(
          (REST_FRONT.shoulder + shoulderOut + breath) * OUT[i],
          side.shoulder * still + angles[4 + i * 2],
          turned,
        );
      const elbow =
        mix(
          (REST_FRONT.elbow + elbowOut) * OUT[i],
          side.elbow * still + angles[5 + i * 2],
          turned,
        ) +
        mix(24, 80, run) * swing;
      return {
        shoulder: mix(shoulder, SIT_ARM.shoulder * OUT[i], sit),
        elbow: mix(elbow, SIT_ARM.elbow * OUT[i], sit),
      };
    }) as Pair<Arm>;

    // The lowest boot is on the ground: the bobbing comes from this. When
    // running he also leaves the ground between steps.
    const planted = GROUND - Math.max(...this.legs.map(lowest));
    const bounce = 10 * run * swing * Math.abs(Math.sin(phase));
    this.down = mix(mix(planted - bounce, 0, air), SIT_DOWN, sit);

    this.squash = {
      x: (1 + 0.07 * crouch) * (1 - 0.05 * middle),
      y: 1 - 0.1 * crouch,
    };

    const nod =
      mix(1.5, 4.5, run) * swing +
      1.5 * Math.sin(phase * 2) * swing +
      lean * turned * 0.7;
    this.head = {
      x: lean * turned * 0.6 * facing,
      y: middle * 5 + breath * 1.2 + crouch * 9,
      angle: nod * facing + this.hang * 0.25,
    };

    const falling =
      state === 'dragged' || (state === 'air' && (!body.jump || body.vy > 0));
    const shut = state === 'land' && body.time < 0.62 * this.landTime;
    const blink = !falling && state !== 'air' && clock % 3.7 < 0.14;
    // He also blinks as he turns past the middle.
    const passing = 1 - (0.85 * Math.max(0, middle - 0.45)) / 0.55;
    let eyeY = 0;
    if (falling) eyeY = 7;
    else if (state === 'crouch') eyeY = -8;
    let open = blink ? 0.12 : 1;
    if (shut) open = 0.18;
    this.face = {
      // The eyes move first, the head follows.
      x: clamp((this.eye - this.yaw) * 16, -20, 20),
      y: eyeY,
      open: Math.min(open, passing),
      size: falling ? 1.14 : 1,
      surprised: falling,
    };

    const surface = this.under(body.x);
    const below = surface
      ? Math.max(0, (surface.top - body.y) / body.world.size)
      : Infinity;
    this.shadow = { below, size: clamp(1 - below / 3, 0.25, 1) };
  }
}
