import { TICK, type Body } from '@/pages/lib/mascot/body';
import { bestJump, route, type Jump } from '@/pages/lib/mascot/planner';
import { clamp, mix, type Surface } from '@/pages/lib/mascot/world';

/** Longest pause that is caught up, in seconds. */
const MAX_CATCH_UP = 0.05;
/** He tries at most this many places before giving up, as each needs a route. */
const TRIES = 6;
/** Less room than this, in body heights, and he runs on the floor instead. */
const RUNWAY = 3;

type Idea = 'sit' | 'stroll' | 'jump' | 'run';

interface Place {
  surface: Surface;
  x: number;
}

/**
 * Decides what Max does next. Use it like this:
 *
 *   const world = new World(height);
 *   const brain = new Brain(new Body(world, settings, stride));
 *   // every frame: read positions, then think, then draw `brain.body`
 *   world.update(measured);
 *   brain.advance(secondsSinceLastFrame);
 *
 * He starts off screen and drops in from the top by himself. Tell him about the
 * page with `scrolled` and `pageJumped`, and about fingers with `hold`, `tap`,
 * `grab`, `dragTo` and `release`.
 *
 * If every place on screen would cover a price or a cart button, he drops out
 * of the bottom and comes back when there is a free one.
 */
export class Brain {
  /** Where he is heading. */
  goal: Place | null = null;

  /**
   * Set it when nobody has touched the page for a while: he finishes what he is
   * doing and starts nothing new, so that the drawing can go to sleep.
   */
  tired = false;

  /** He is on his way to the floor, to run across it. */
  private toRunway = false;

  /** What he did last, as he does something else next. */
  private last: Idea | null = null;

  private rest = 0;

  private scrollWait = 0;

  private left = 0;

  private nowhere = false;

  private held = false;

  readonly body: Body;

  private readonly random: () => number;

  /** @param random swap it to make him predictable in tests. */
  constructor(body: Body, random: () => number = Math.random) {
    this.body = body;
    this.random = random;
  }

  /**
   * Nothing will move until his next idea, so the drawing may go to sleep
   * (after `settings.sleepAfter`). Wake it on touch, scroll or page changes.
   */
  get resting() {
    const { body } = this;
    if (this.scrollWait > 0 || this.held) return false;
    if (body.state === 'away') return this.nowhere;
    return (
      body.free && body.settled && !this.goal && body.turn === 0 && this.fine
    );
  }

  /** Whether he may stay where he is. */
  private get fine() {
    const { on, world, x } = this.body;
    return on != null && world.canRest(on, x);
  }

  /** Moves everything on by real time, in fixed steps. */
  advance(seconds: number) {
    this.body.follow();
    this.left += Math.min(Math.max(seconds, 0), MAX_CATCH_UP);
    while (this.left >= TICK) {
      this.left -= TICK;
      this.step();
    }
  }

  step() {
    const { body } = this;
    if (this.scrollWait > 0) this.scrollWait -= TICK;
    else if (body.state === 'away') this.comeBack();
    else if (body.free && !this.held) this.think();
    body.step(TICK);
    // Whatever threw him off his feet also ended his plan.
    if (body.state === 'away' || body.state === 'dragged') this.goal = null;
    if (!this.goal) this.toRunway = false;
  }

  /* ---------- What the page tells him ---------- */

  /** Call on every scroll event. He starts nothing new until it is over. */
  scrolled() {
    this.scrollWait = this.body.settings.scrollWait;
    this.goal = null;
    this.body.stop();
  }

  /** The page changed under him (navigation, restored scroll, filters). */
  pageJumped() {
    if (this.body.state === 'dragged') return;
    this.scrolled();
    this.body.vanish();
  }

  /** A finger rests on him: he stops, and starts nothing until it is gone. */
  hold(held: boolean) {
    this.held = held;
    if (!held) return;
    this.goal = null;
    this.body.stop();
  }

  /** A quick tap: he hops away, so what he covered is free at once. */
  tap() {
    const { body } = this;
    const { world, on, stopsAt: x, settings } = body;
    if (!on || body.state === 'crouch' || body.state === 'push') return;
    this.toRunway = false;
    this.goal = null;
    const jumps = this.shuffle(world.surfaces)
      .map((surface): Jump | null => {
        const spots = world.restSpots(surface).filter((spot) => {
          const gap = Math.abs(spot - x) / world.size;
          // In one hop, as he doesn't come down before the goal here.
          if (surface === on) return gap > 0.8 && gap <= settings.longestGap;
          return gap > 0.8 || Math.abs(surface.top - on.top) > 1.1 * world.size;
        });
        if (!spots.length) return null;
        const goalX = this.pick(spots);
        const jump = bestJump(world, settings, on, surface, x, goalX, true);
        // It may come down short of the goal, but not where he is now.
        const gone =
          jump &&
          (Math.abs(jump.landing - x) > 0.7 * world.size ||
            Math.abs(surface.top - on.top) > 1.1 * world.size);
        if (!gone) return null;
        this.goal ??= { surface, x: goalX };
        return jump;
      })
      .filter(Boolean);
    if (jumps.length) {
      body.stop();
      body.jumpTo(jumps[0]);
    } else body.leave();
  }

  /** A drag starts. x, y: the finger on the screen; ms: the event's time. */
  grab(x: number, y: number, ms: number) {
    this.goal = null;
    this.body.grab(x, y, ms);
  }

  dragTo(x: number, y: number, ms: number) {
    this.body.dragTo(x, y, ms);
  }

  release(ms: number) {
    this.body.release(ms);
  }

  /** Send him somewhere. Returns false if there is no way. */
  goTo(surface: Surface, x: number, hurry = false) {
    const { body } = this;
    const { world, on, settings } = body;
    if (!on) return false;
    const [left, right] = world.range(surface);
    x = clamp(x, left, right);
    if (surface === on) {
      this.goal = { surface, x };
      body.walkTo(x, hurry);
      return true;
    }
    const jump = route(world, settings, on, body.x, surface, x);
    if (!jump) return false;
    this.goal = { surface, x };
    body.jumpTo(jump);
    return true;
  }

  /* ---------- Thinking ---------- */

  /** He stands or sits, has nothing to do, and the page is still. */
  private think() {
    const { body } = this;
    const { on, world, x } = body;
    if (this.goal) {
      // Down on the floor: off he runs, from wherever he landed.
      if (this.toRunway && on === world.floor) {
        this.toRunway = false;
        if (this.runAcross()) return;
      }
      const { surface, x: goalX } = this.goal;
      const there = surface === on && Math.abs(goalX - x) <= 0.05 * world.size;
      const going =
        !there &&
        world.has(surface) &&
        world.canRest(surface, goalX) &&
        this.goTo(surface, goalX);
      if (going) return;
      this.goal = null;
      this.restAWhile();
    }
    if (!this.fine) {
      this.moveOn();
      return;
    }
    this.rest -= TICK;
    if (this.rest <= 0 && !this.tired) this.decide();
  }

  /** He may not stay here: the nearest free place will do. */
  private moveOn() {
    const { body } = this;
    const { world, on, x } = body;
    // His card went off the top: he comes back in from there.
    if (body.y <= world.ceiling) {
      body.vanish();
      return;
    }
    const near = world
      .restSpots(on)
      .sort((a, b) => Math.abs(a - x) - Math.abs(b - x))[0];
    if (near != null) this.goTo(on, near);
    else if (!this.goElsewhere()) body.leave();
  }

  private comeBack() {
    const { body } = this;
    const { world, settings } = body;
    this.rest = Math.min(this.rest, settings.shortRest) - TICK;
    if (this.rest > 0) return;
    // Until the next try, if there is no free place.
    this.rest = settings.shortRest;
    const places = this.places(world.surfaces);
    this.nowhere = places.length === 0;
    if (this.nowhere) return;
    const { surface, x } = this.pick(places);
    this.restAWhile();
    body.dropIn(surface, x);
  }

  /**
   * His next idea: sit, stroll, jump or run, but not what he just did if
   * anything else works. One he can't carry out here is dropped for another, as
   * he would only stand around for one more rest.
   */
  private decide() {
    const { body } = this;
    const { world, on, x, settings } = body;
    this.restAWhile();
    const strolls = world
      .restSpots(on)
      .filter((spot) => Math.abs(spot - x) > 0.4 * world.size);
    const did = (name: Idea, worked: boolean) => {
      if (worked) this.last = name;
      return worked;
    };
    const move = (name: Idea, possible: boolean, go: () => boolean) => () => {
      if (!possible) return false;
      if (body.state !== 'sit') return did(name, go());
      // First up on his feet, then he thinks again.
      body.stand();
      this.rest = settings.shortRest;
      return true;
    };
    // Each tells whether it worked out.
    let ideas = [
      {
        name: 'sit',
        weight: settings.sitWeight,
        act: () => {
          body.sit();
          return did('sit', body.state === 'sit');
        },
      },
      {
        name: 'stroll',
        weight: settings.strollWeight,
        act: move('stroll', strolls.length > 0, () =>
          this.goTo(on, this.pick(strolls)),
        ),
      },
      {
        name: 'jump',
        weight: settings.jumpWeight,
        act: move('jump', this.elsewhere().length > 0, () =>
          this.goElsewhere(),
        ),
      },
      {
        name: 'run',
        weight: settings.runWeight,
        act: move(
          'run',
          strolls.length > 0 || on !== world.floor,
          () => this.goToRunway() || this.runAcross(),
        ),
      },
    ].filter(({ weight }) => weight > 0);
    while (ideas.length) {
      const fresh = ideas.filter(({ name }) => name !== this.last);
      const choice = fresh.length ? fresh : ideas;
      const total = choice.reduce((sum, { weight }) => sum + weight, 0);
      let dice = this.random() * total;
      const idea =
        choice.find(({ weight }) => {
          dice -= weight;
          return dice < 0;
        }) ?? choice[choice.length - 1];
      if (idea.act()) return;
      ideas = ideas.filter((other) => other !== idea);
    }
    // Nothing works here, or every weight is zero: he just stands.
  }

  /** Runs to the far end of what he stands on. False if there is no room. */
  private runAcross() {
    const { on, world, x } = this.body;
    const farthest = this.farthest(on);
    return (
      Math.abs(farthest - x) > 0.4 * world.size && this.goTo(on, farthest, true)
    );
  }

  /**
   * On a card too short to run on, he goes down to the nearer end of the floor
   * first. False if he can run here, or if the floor is no better.
   */
  private goToRunway() {
    const { on, world, x } = this.body;
    const { floor, size } = world;
    if (on === floor || Math.abs(this.farthest(on) - x) >= RUNWAY * size) {
      return false;
    }
    const spots = world.restSpots(floor);
    if (!spots.length) return false;
    const left = Math.min(...spots);
    const right = Math.max(...spots);
    if (right - left < RUNWAY * size) return false;
    this.toRunway = this.goTo(floor, x - left < right - x ? left : right);
    return this.toRunway;
  }

  /** The free place farthest from him on a surface, or where he is. */
  private farthest(surface: Surface) {
    const { world, x } = this.body;
    return world
      .restSpots(surface)
      .reduce((a, b) => (Math.abs(b - x) > Math.abs(a - x) ? b : a), x);
  }

  /** One free place on each surface but his own. */
  private elsewhere() {
    const { world, on } = this.body;
    return this.places(world.surfaces.filter((s) => s !== on));
  }

  private goElsewhere() {
    return this.shuffle(this.elsewhere())
      .slice(0, TRIES)
      .some(({ surface, x }) => this.goTo(surface, x));
  }

  /** One free place on each surface that has any. */
  private places(surfaces: Surface[]): Place[] {
    return surfaces.flatMap((surface) => {
      const spots = this.body.world.restSpots(surface);
      return spots.length ? [{ surface, x: this.pick(spots) }] : [];
    });
  }

  private restAWhile() {
    const { restMin, restMax } = this.body.settings;
    this.rest = mix(restMin, restMax, this.random());
  }

  private pick<T>(list: T[]): T {
    return list[
      Math.min(Math.floor(this.random() * list.length), list.length - 1)
    ];
  }

  private shuffle<T>(list: T[]): T[] {
    return list
      .map((item) => ({ item, order: this.random() }))
      .sort((a, b) => a.order - b.order)
      .map(({ item }) => item);
  }
}
