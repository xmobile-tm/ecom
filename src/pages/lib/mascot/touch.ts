import type { Brain } from '@/pages/lib/mascot/brain';
import { TALL, type Pose } from '@/pages/lib/mascot/pose';
import { clamp } from '@/pages/lib/mascot/world';

/** Width of the part of him that takes touches, in body heights. */
const TOUCH_WIDTH = 0.64;
/** Size of the "x" to touch, in pixels. */
export const HIDE_BUTTON = 44;
/** How long the "x" stays after the finger has let go, in ms. */
const HIDE_BUTTON_TIME = 5000;
/** Closest the "x" comes to the sides and the app bar, in pixels. */
const MARGIN = 4;

const prevent = (event: Event) => event.preventDefault();

/** One finger (or the mouse) on him, from down to up. */
interface Press {
  id: number;
  x: number;
  y: number;
  ms: number;
  /** `ready` may still become any of the others. */
  kind: 'ready' | 'drag' | 'long';
}

/**
 * Fingers on Max. `area` is laid over his body and is all that takes touches:
 *
 * - moved: he is dragged, and falls with the finger's speed when let go
 * - quick tap: he hops away, and the area is off until he has landed, so that
 *   what he covered can be used at once
 * - held still: he waits and the `hideButton` shows up by his head
 *
 * Call `place` in the drawing part of every frame, `close` when the page
 * scrolls or changes, `cancel` when he gets covered, and `stop` at the end.
 */
export class Touch {
  private press: Press | null = null;

  private longTimer: number | undefined;

  private closeTimer: number | undefined;

  /** The "x" is on the screen. */
  private asking = false;

  /** Tapped: `leaving` until he is off the ground, `flying` until he lands. */
  private hop: 'leaving' | 'flying' | null = null;

  constructor(
    private readonly area: HTMLElement,
    private readonly hideButton: HTMLElement,
    private readonly brain: Brain,
  ) {
    area.addEventListener('pointerdown', this.down);
    area.addEventListener('pointermove', this.move);
    area.addEventListener('pointerup', this.up);
    area.addEventListener('pointercancel', this.lost);
    area.addEventListener('lostpointercapture', this.lost);
    // Without these a touch would go on to select text, open the browser's
    // long-press menu, or click what is behind him once he is gone.
    area.addEventListener('touchstart', prevent, { passive: false });
    area.addEventListener('mousedown', prevent);
    area.addEventListener('contextmenu', prevent);
    window.addEventListener('pointerdown', this.elsewhere, { passive: true });
  }

  stop() {
    this.cancel();
    const { area } = this;
    area.removeEventListener('pointerdown', this.down);
    area.removeEventListener('pointermove', this.move);
    area.removeEventListener('pointerup', this.up);
    area.removeEventListener('pointercancel', this.lost);
    area.removeEventListener('lostpointercapture', this.lost);
    area.removeEventListener('touchstart', prevent);
    area.removeEventListener('mousedown', prevent);
    area.removeEventListener('contextmenu', prevent);
    window.removeEventListener('pointerdown', this.elsewhere);
  }

  /** Puts the area and the "x" where he is now. Writes only. */
  place(pose: Pose) {
    const { area, hideButton, brain } = this;
    const { body } = brain;
    const { x, y, state, world } = body;
    const { size } = world;
    const away = state === 'away';
    if (away) this.cancel();
    if (this.hop && state === 'air') this.hop = 'flying';
    // He may have been tapped while still landing, which isn't the end of it.
    const landed = this.hop === 'flying' && state === 'land';
    if (away || landed || body.free) this.hop = null;

    const off = away || this.hop != null;
    area.style.visibility = off ? 'hidden' : '';
    if (off) return;
    // Sitting, he is lower than when he stands.
    const top = y - size + (pose.down * size) / TALL;
    area.style.width = `${TOUCH_WIDTH * size}px`;
    // Down to the edge he sits on: his boots may hang beside a heart button.
    area.style.height = `${y - top}px`;
    area.style.transform = `translate(${x - (TOUCH_WIDTH / 2) * size}px, ${top}px)`;

    if (!this.asking) return;
    // Beside his head, on the side with more room.
    const beside = (TOUCH_WIDTH / 2) * size;
    const left = x < world.width / 2 ? x + beside : x - beside - HIDE_BUTTON;
    const buttonX = clamp(left, MARGIN, world.width - HIDE_BUTTON - MARGIN);
    const buttonY = clamp(
      top - HIDE_BUTTON / 2,
      world.ceiling + MARGIN,
      world.floor.top - HIDE_BUTTON,
    );
    hideButton.style.transform = `translate(${buttonX}px, ${buttonY}px)`;
    hideButton.style.visibility = '';
  }

  /** Takes the "x" away, and lets him go on with his life. */
  close() {
    window.clearTimeout(this.closeTimer);
    if (!this.asking) return;
    this.asking = false;
    this.hideButton.style.visibility = 'hidden';
    this.brain.hold(false);
  }

  /** Whatever the finger was doing is over, and it was no tap. */
  cancel() {
    this.end(performance.now());
    this.close();
  }

  private down = (event: PointerEvent) => {
    const { pointerId: id, clientX: x, clientY: y, timeStamp: ms } = event;
    if (this.press || !event.isPrimary || event.button !== 0) return;
    this.close();
    this.press = { id, x, y, ms, kind: 'ready' };
    this.brain.hold(true);
    this.longTimer = window.setTimeout(
      this.heldStill,
      this.brain.body.settings.longPress * 1000,
    );
    this.area.setPointerCapture(id);
  };

  private move = (event: PointerEvent) => {
    const { press, brain } = this;
    if (press?.id !== event.pointerId) return;
    const { clientX: x, clientY: y, timeStamp: ms } = event;
    if (press.kind !== 'drag') {
      const moved = Math.hypot(x - press.x, y - press.y);
      if (moved <= brain.body.settings.dragFrom) return;
      window.clearTimeout(this.longTimer);
      this.close();
      press.kind = 'drag';
      brain.hold(false);
      brain.grab(press.x, press.y, press.ms);
    }
    brain.dragTo(x, y, ms);
  };

  private up = (event: PointerEvent) => {
    if (this.press?.id !== event.pointerId) return;
    const tapped = this.press.kind === 'ready';
    this.end(event.timeStamp);
    if (!tapped) return;
    this.hop = 'leaving';
    // Not in the next frame, as the next touch may come before it.
    this.area.style.visibility = 'hidden';
    this.brain.tap();
  };

  /** The browser took the finger away from us. After `up` there is none. */
  private lost = (event: PointerEvent) => {
    if (this.press?.id === event.pointerId) this.end(event.timeStamp);
  };

  private end(ms: number) {
    const { press, brain } = this;
    if (!press) return;
    this.press = null;
    window.clearTimeout(this.longTimer);
    if (press.kind === 'drag') brain.release(ms);
    // While the "x" is there he goes on waiting.
    if (this.asking) {
      this.closeTimer = window.setTimeout(() => this.close(), HIDE_BUTTON_TIME);
    } else brain.hold(false);
  }

  private heldStill = () => {
    if (!this.press) return;
    this.press.kind = 'long';
    // The next frame shows it, in the right place.
    this.asking = true;
  };

  private elsewhere = ({ target }: Event) => {
    const inside = [this.area, this.hideButton].some((element) =>
      element.contains(target as Node),
    );
    if (!inside) this.close();
  };
}
