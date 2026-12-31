import { arcBetween, type Jump } from '@/pages/lib/mascot/planner';
import type { MascotSettings } from '@/pages/lib/mascot/settings';
import { clamp, mix, type Surface, type World } from '@/pages/lib/mascot/world';

/** `away` = off the screen, don't draw him. */
export type BodyState =
  | 'idle'
  | 'sit'
  | 'walk'
  | 'crouch'
  | 'push'
  | 'air'
  | 'land'
  | 'dragged'
  | 'away';

/**
 * How far one full cycle (two steps) carries him, in body heights, for a blend
 * from walking (0) to running (1). It comes from the drawing, so that his feet
 * never slide.
 */
export type Stride = (run: number) => number;

/** One movement step, in seconds. */
export const TICK = 1 / 120;

/** He walks only once he has turned this far. */
const TURNED = 0.55;
/** He is where he wanted to be, in body heights. */
const CLOSE = 0.03;
/** The finger holds him by the head: distance to his feet, in body heights. */
const HANG = 0.85;
/** The throw speed is the finger's average over this time. */
const THROW_MS = 80;

/**
 * Where he is and how he moves. It carries out orders (walk, jump, sit, being
 * dragged) and knows gravity, but decides nothing: that is `Brain`.
 *
 * (x, y) is the point between his feet, on the screen. The drawing reads the
 * public fields and must not change them.
 */
export class Body {
  x = 0;

  y = 0;

  vx = 0;

  vy = 0;

  state: BodyState = 'away';

  /** Seconds in this state. */
  time = 0;

  /** What he stands on. Null in the air, when dragged and when away. */
  on: Surface | null = null;

  /** Where he wants to look: -1 left, 0 at the customer, 1 right. */
  face = 0;

  /** How far he has turned there, from -1 to 1, at an even speed. */
  turn = 0;

  /** How much his legs swing, 0 to 1. */
  swing = 0;

  /** Blend from walking (0) to running (1). */
  run = 0;

  /** Where he is in the walking cycle, in radians (2 pi = two steps). */
  phase = 0;

  /** How hard the last landing was, 0.35 to 1. */
  hit = 0;

  /** The jump he is walking to or making. */
  jump: Jump | null = null;

  private target: number | null = null;

  private hurry = false;

  private wantsRun = false;

  private ignore: Surface[] = [];

  private leaving = false;

  /** `on.left` when last looked at, to ride along sideways. */
  private onLeft = 0;

  private finger = { x: 0, y: 0 };

  private grip = { x: 0, y: 0 };

  private trail: { x: number; y: number; ms: number }[] = [];

  readonly world: World;

  readonly settings: MascotSettings;

  private readonly stride: Stride;

  constructor(world: World, settings: MascotSettings, stride: Stride) {
    this.world = world;
    this.settings = settings;
    this.stride = stride;
  }

  /** `turn` with a soft start and end: use this one for drawing. */
  get yaw() {
    const t = Math.abs(this.turn);
    return Math.sign(this.turn) * t * t * (3 - 2 * t);
  }

  /** Standing or sitting with nothing left to do. */
  get free() {
    return (
      (this.state === 'idle' || this.state === 'sit') &&
      this.target == null &&
      !this.jump
    );
  }

  /** Nothing moved under him since he was last put on what he stands on. */
  get settled() {
    const { world, on, state, x, y } = this;
    return (
      on != null &&
      world.has(on) &&
      y === on.top &&
      this.onLeft === on.left &&
      (state !== 'sit' || world.canSit(on, x))
    );
  }

  private enter(state: BodyState) {
    this.state = state;
    this.time = 0;
  }

  private forget() {
    this.target = null;
    this.jump = null;
    this.hurry = false;
    this.leaving = false;
  }

  private standOn(surface: Surface) {
    this.on = surface;
    this.onLeft = surface.left;
    this.y = surface.top;
    this.vx = 0;
    this.vy = 0;
  }

  /* ---------- Orders ---------- */

  /** Walk along what he stands on. He runs if it is far, or in a hurry. */
  walkTo(x: number, hurry = false) {
    if (!this.on) return;
    this.forget();
    this.target = x;
    this.hurry = hurry;
    if (this.state === 'sit') this.enter('idle');
  }

  /** Walk to where the jump starts, then make it. */
  jumpTo(jump: Jump) {
    if (!this.on) return;
    this.walkTo(jump.takeoff);
    this.jump = jump;
  }

  /** Drop out of the bottom of the screen. */
  leave() {
    if (!this.on) return;
    this.jumpTo({
      to: this.world.floor,
      takeoff: this.x,
      landing: this.x,
      hop: this.settings.hop,
      ignore: [],
    });
    this.leaving = true;
  }

  /** Give up walking and any jump that hasn't left the ground. */
  stop() {
    if (!this.on) return;
    this.forget();
    if (this.state === 'crouch' || this.state === 'push') this.enter('idle');
  }

  /** Sits down if his boots would cover nothing. If not, he stays standing. */
  sit() {
    const { free, state, world, on, x } = this;
    if (free && state === 'idle' && world.canSit(on, x)) this.enter('sit');
  }

  stand() {
    if (this.state === 'sit') this.enter('idle');
  }

  /** Off the screen at once, e.g. because the page changed under him. */
  vanish() {
    this.forget();
    this.on = null;
    this.vx = 0;
    this.vy = 0;
    this.face = 0;
    this.turn = 0;
    this.swing = 0;
    this.enter('away');
  }

  /** Fall in from the top, onto `surface` if it is still there by then. */
  dropIn(surface: Surface, x: number) {
    this.vanish();
    this.x = x;
    this.y = this.world.ceiling;
    this.ignore = this.world.surfaces.filter((s) => s.top < surface.top);
    this.enter('air');
  }

  private fall() {
    this.forget();
    this.on = null;
    this.vx = 0;
    this.vy = 0;
    this.ignore = [];
    this.enter('air');
  }

  /* ---------- Dragging ---------- */

  /** A finger takes hold of him. Works in any state. `ms`: event time. */
  grab(x: number, y: number, ms: number) {
    this.forget();
    this.on = null;
    this.vx = 0;
    this.vy = 0;
    this.face = 0;
    this.finger = { x, y };
    this.grip = { x: this.x - x, y: this.y - y };
    this.trail = [{ x, y, ms }];
    this.enter('dragged');
  }

  dragTo(x: number, y: number, ms: number) {
    if (this.state !== 'dragged') return;
    this.finger = { x, y };
    // One older place stays, as a slow phone tells us only now and then.
    this.trail = this.trail.filter(
      (_, i, all) => !all[i + 1] || ms - all[i + 1].ms <= THROW_MS,
    );
    this.trail.push({ x, y, ms });
  }

  /** Let go: he keeps the finger's speed, up to the limit, and falls. */
  release(ms: number) {
    if (this.state !== 'dragged') return;
    this.hang();
    const { trail } = this;
    this.trail = [];
    this.ignore = [];
    const since = trail.findIndex((p) => ms - p.ms <= THROW_MS);
    // Not if the finger had stopped before it let go.
    if (since >= 0 && trail.length > 1) {
      const last = trail[trail.length - 1];
      const first = trail[Math.min(since, trail.length - 2)];
      const seconds = Math.max(ms - first.ms, 16) / 1000;
      const vx = (last.x - first.x) / seconds;
      const vy = (last.y - first.y) / seconds;
      const speed = Math.hypot(vx, vy);
      const limit = this.settings.throwSpeed * this.world.size;
      const scale = speed > limit ? limit / speed : 1;
      this.vx = vx * scale;
      this.vy = vy * scale;
    }
    this.face = Math.abs(this.vx) > this.world.size ? Math.sign(this.vx) : 0;
    this.enter('air');
  }

  private hang() {
    const { world } = this;
    const [left, right] = world.range(world.floor);
    this.x = clamp(this.finger.x + this.grip.x, left, right);
    this.y = clamp(
      this.finger.y + this.grip.y,
      Math.min(world.highest, world.floor.top),
      world.floor.top,
    );
  }

  /* ---------- Movement ---------- */

  /**
   * Keeps him on what he stands on. Called before every drawing, so that he
   * never lags behind his card while scrolling.
   */
  follow() {
    const { world, on } = this;
    if (!on) return;
    if (!world.has(on)) {
      // If it went off the top there is nobody to see him fall from there.
      if (this.y <= world.ceiling) this.vanish();
      else this.fall();
      return;
    }
    const moved = on.left - this.onLeft;
    this.x += moved;
    if (this.target != null) this.target += moved;
    this.onLeft = on.left;
    this.y = on.top;
    if (on !== world.floor && on.top >= world.floor.top) {
      this.stop();
      this.standOn(world.floor);
    }
    const [left, right] = world.range(world.floor);
    this.x = clamp(this.x, left, right);
    if (this.on !== world.floor && !world.over(on, this.x)) this.fall();
    // E.g. his card came down to the bottom menu.
    else if (this.state === 'sit' && !world.canSit(this.on, this.x)) {
      this.stand();
    }
  }

  /** One fixed step. Use `Brain.advance`, which makes them from real time. */
  step(dt = TICK) {
    this.follow();
    this.time += dt;
    let want = 0;
    if (this.state === 'idle' || this.state === 'walk')
      want = this.stepWalk(dt);
    else if (this.state === 'crouch') {
      if (this.time > this.settings.crouchTime) this.enter('push');
    } else if (this.state === 'push') {
      if (this.time > this.settings.pushTime) this.pushOff();
    } else if (this.state === 'air') this.stepAir(dt);
    else if (this.state === 'land') {
      const { landTimeMin, landTimeMax } = this.settings;
      if (this.time > mix(landTimeMin, landTimeMax, this.hit)) {
        this.enter('idle');
        this.face = 0;
      }
    } else if (this.state === 'dragged') {
      const ease = 1 - Math.exp(-14 * dt);
      this.grip.x = mix(this.grip.x, 0, ease);
      this.grip.y = mix(this.grip.y, HANG * this.world.size, ease);
      this.hang();
    } else if (this.state === 'sit') this.face = 0;
    this.stepLegs(want, dt);
    this.world.settle();
  }

  /** Returns the direction he wants to walk in, or 0. */
  private stepWalk(dt: number) {
    const { world, on, settings } = this;
    if (this.target == null || !on) {
      this.face = 0;
      if (this.swing === 0) this.state = 'idle';
      return 0;
    }
    const [left, right] = world.range(on);
    const away = clamp(this.target, left, right) - this.x;
    const distance = Math.abs(away);
    // One more step also makes him faster, so he needs more room to stop.
    const swing = Math.min(this.swing + dt / settings.startTime, 1);
    if (
      distance > CLOSE * world.size &&
      distance > this.brakingFrom(swing) + this.speed * swing * dt
    ) {
      this.face = Math.sign(away);
      this.hurry = this.hurry && distance > world.size;
      this.wantsRun = this.hurry || distance > settings.runFrom * world.size;
      if (this.state !== 'walk') this.enter('walk');
      return this.face;
    }
    if (this.swing > 0) return 0;
    if (!this.jump) {
      this.forget();
      this.face = 0;
      this.enter('idle');
      return 0;
    }
    // Look where the jump goes, then crouch.
    this.face = Math.sign(this.jump.landing - this.x) || 1;
    if (this.turn * this.face >= 0.9) this.enter('crouch');
    return 0;
  }

  /** Pixels he still moves if he stops walking at this `swing`. */
  private brakingFrom(swing: number) {
    return (this.speed * swing * swing * this.settings.stopTime) / 2;
  }

  /** Where he comes to a stop if he stops walking now. */
  get stopsAt() {
    return this.x + Math.sign(this.turn) * this.brakingFrom(this.swing);
  }

  /** Pixels per second at full swing. */
  private get speed() {
    const { walkPace, runPace } = this.settings;
    return (
      (this.stride(this.run) * this.world.size * this.pace(walkPace, runPace)) /
      2
    );
  }

  private pace(walk: number, run: number) {
    return mix(walk, run, this.run);
  }

  private pushOff() {
    const { world, jump, settings } = this;
    if (!jump || !world.has(jump.to)) {
      this.stop();
      return;
    }
    const arc = arcBetween(
      world,
      settings,
      this.x,
      this.y,
      jump.landing,
      jump.to.top,
      jump.hop,
    );
    this.vx = arc.vx;
    this.vy = arc.vy;
    this.ignore = this.leaving ? world.surfaces : jump.ignore;
    this.on = null;
    this.target = null;
    this.enter('air');
  }

  private stepAir(dt: number) {
    const { world, settings } = this;
    const gravity = settings.gravity * world.size;
    const [left, right] = world.range(world.floor);
    const x0 = this.x;
    const y0 = this.y;
    this.x = clamp(x0 + this.vx * dt, left, right);
    if (this.x === left || this.x === right) this.vx = 0;
    this.y = y0 + this.vy * dt + 0.5 * gravity * dt * dt;
    this.vy += gravity * dt;
    // He can't be thrown out of the top either. Jumps are planned to fit.
    const highest = Math.min(y0, world.highest);
    if (!this.jump && this.y < highest) {
      this.y = highest;
      this.vy = 0;
    }

    if (this.leaving) {
      if (this.y - world.size > world.bottom) this.vanish();
      return;
    }
    let landed = world.landing(x0, y0, this.x, this.y, this.ignore);
    // The floor is the last stop, however he got below it.
    if (!landed && this.y >= world.floor.top) {
      landed = { surface: world.floor, x: this.x };
    }
    if (!landed) return;
    this.x = landed.x;
    this.hit = clamp(
      this.vy / Math.sqrt(2 * gravity * 3.4 * world.size),
      0.35,
      1,
    );
    this.forget();
    this.standOn(landed.surface);
    this.enter('land');
  }

  private stepLegs(want: number, dt: number) {
    const { settings } = this;
    // He turns back to the customer only once he has nearly stopped.
    if (this.swing <= 0.25 || want) {
      const most = dt / settings.turnTime;
      this.turn += clamp(this.face - this.turn, -most, most);
    }
    const walking = want && this.turn * want > TURNED ? 1 : 0;
    this.swing += clamp(
      walking - this.swing,
      -dt / settings.stopTime,
      dt / settings.startTime,
    );
    this.run = mix(
      this.run,
      this.wantsRun && want ? 1 : 0,
      1 - Math.exp(-6 * dt),
    );
    if (!this.on) this.swing = 0;
    if (!this.swing) {
      this.phase = 0;
      return;
    }
    this.phase += this.pace(settings.walkPace, settings.runPace) * Math.PI * dt;
    const [left, right] = this.world.range(this.on);
    this.x = clamp(
      this.x + Math.sign(this.turn) * this.swing * this.speed * dt,
      left,
      right,
    );
  }
}
