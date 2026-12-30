import { MaxPainter, loadMax } from '@/pages/components/mascot/drawMax';
import { Body } from '@/pages/lib/mascot/body';
import { Brain } from '@/pages/lib/mascot/brain';
import { setMascotHidden } from '@/pages/lib/mascot/choice';
import { watchCovered } from '@/pages/lib/mascot/covered';
import { Page } from '@/pages/lib/mascot/page';
import { Pose, stride } from '@/pages/lib/mascot/pose';
import type { MascotSettings } from '@/pages/lib/mascot/settings';
import { HIDE_BUTTON, Touch } from '@/pages/lib/mascot/touch';
import { World } from '@/pages/lib/mascot/world';
import { usePlatform } from '@/pages/lib/PlatformContext';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/router';
import { useEffect, useRef } from 'react';

/** Above the bottom menu (1000), below the app bar (1100) and dialogs (1300). */
const Z_INDEX = 1050;

/** How long he must have been still before he sleeps, in ms, so that sitting
 * down or shaking off a landing isn't frozen halfway. */
const CALM = 1000;
/** How often he looks around while he sleeps, in ms. */
const LOOK_EVERY = 1000;

/**
 * Max while he is on the screen: moves and draws him every frame, and stops
 * when he sleeps, is covered by a dialog, or the tab is hidden.
 */
class Show {
  readonly brain: Brain;

  private readonly page: Page;

  private readonly world: World;

  private readonly pose: Pose;

  private readonly touch: Touch;

  private painter: MaxPainter;

  private ratio = window.devicePixelRatio;

  /** The next frame while he is awake, the next look while he sleeps. */
  private frame: number | null = null;

  private lookTimer: number | null = null;

  private lastFrame: number | null = null;

  private lastTouch = performance.now();

  private lastMove = performance.now();

  private lastScroll = window.scrollY;

  private covered = false;

  /** Bottom of the app bar, as last given to the layer. */
  private ceiling = 0;

  private readonly stopWatching: () => void;

  private readonly layer: HTMLElement;

  private readonly canvas: HTMLCanvasElement;

  private readonly sheet: CanvasImageSource;

  private readonly settings: Readonly<MascotSettings>;

  constructor(
    layer: HTMLElement,
    canvas: HTMLCanvasElement,
    touchArea: HTMLElement,
    hideButton: HTMLElement,
    sheet: CanvasImageSource,
    settings: Readonly<MascotSettings>,
    height: number,
  ) {
    this.layer = layer;
    this.canvas = canvas;
    this.sheet = sheet;
    this.settings = settings;
    // First, as it is the only one that can fail (no canvas to be had).
    this.painter = new MaxPainter(canvas, sheet, height, this.ratio);
    this.world = new World(height);
    this.brain = new Brain(new Body(this.world, settings, stride));
    this.pose = new Pose(this.brain.body);
    this.touch = new Touch(touchArea, hideButton, this.brain);
    this.page = new Page(this.look);
    // Only the page itself. Lists inside it may scroll by themselves all the
    // time (the brands on the home page), and he rides along with those anyway.
    window.addEventListener('scroll', this.scrolled, { passive: true });
    window.addEventListener('pointerdown', this.touched, { passive: true });
    // On a computer people watch him with the mouse, without clicking.
    window.addEventListener('pointermove', this.touched, { passive: true });
    window.addEventListener('resize', this.wake);
    document.addEventListener('visibilitychange', this.startOrStop);
    this.stopWatching = watchCovered((covered) => {
      this.covered = covered;
      this.startOrStop();
    });
  }

  /** Another page is shown, or the same one with other filters. */
  pageChanged = () => {
    this.lastScroll = window.scrollY;
    this.page.refresh();
    this.touch.close();
    this.brain.pageJumped();
    this.touched();
  };

  stop() {
    this.pause();
    this.stopWatching();
    this.touch.stop();
    this.page.stop();
    // The next `Show` in this layer starts without an app bar.
    this.layer.style.clipPath = '';
    window.removeEventListener('scroll', this.scrolled);
    window.removeEventListener('pointerdown', this.touched);
    window.removeEventListener('pointermove', this.touched);
    window.removeEventListener('resize', this.wake);
    document.removeEventListener('visibilitychange', this.startOrStop);
  }

  private get allowed() {
    return !this.covered && !document.hidden;
  }

  private startOrStop = () => {
    this.layer.style.visibility = this.covered ? 'hidden' : '';
    if (this.allowed) this.wake();
    else {
      this.touch.cancel();
      this.pause();
    }
  };

  private pause() {
    if (this.frame != null) cancelAnimationFrame(this.frame);
    if (this.lookTimer != null) window.clearInterval(this.lookTimer);
    this.frame = null;
    this.lookTimer = null;
    this.lastFrame = null;
  }

  private wake = () => {
    this.lastMove = performance.now();
    if (!this.allowed || this.frame != null) return;
    this.pause();
    this.frame = requestAnimationFrame(this.next);
  };

  private sleep() {
    this.pause();
    this.lookTimer = window.setInterval(this.look, LOOK_EVERY);
  }

  /** While he sleeps: did anything move that he has to react to? */
  private look = () => {
    if (this.lookTimer == null) return;
    const { brain, page, world } = this;
    world.update(page.measure());
    const placeToReturnTo =
      brain.body.state === 'away' &&
      world.surfaces.some((surface) => world.restSpots(surface).length > 0);
    if (!brain.resting || placeToReturnTo) this.wake();
  };

  private touched = () => {
    this.lastTouch = performance.now();
    this.wake();
  };

  private scrolled = () => {
    // No finger scrolls a whole screen at once: it was put there.
    const jumped =
      Math.abs(window.scrollY - this.lastScroll) > window.innerHeight;
    this.lastScroll = window.scrollY;
    this.touch.close();
    if (jumped) this.brain.pageJumped();
    else this.brain.scrolled();
    this.touched();
  };

  private next = (now: number) => {
    const { brain, page, pose, world, lastFrame } = this;
    const seconds = lastFrame == null ? 0 : (now - lastFrame) / 1000;
    this.lastFrame = now;

    // Everything is read before anything is written.
    const measured = page.measure();
    const ratio = window.devicePixelRatio;

    const idle = now - this.lastTouch > this.settings.sleepAfter * 1000;

    world.update(measured);
    // His pauses can be shorter than `CALM`, so he has to be told to stop.
    brain.tired = idle;
    brain.advance(seconds);
    pose.update(seconds);
    if (ratio !== this.ratio) {
      this.ratio = ratio;
      this.painter = new MaxPainter(this.canvas, this.sheet, world.size, ratio);
    }
    this.painter.draw(pose);
    this.touch.place(pose);
    // He goes behind the app bar. On a phone it is a part of the page, so the
    // order of the layers doesn't do that, and he would cover the search field.
    if (world.ceiling !== this.ceiling) {
      this.ceiling = world.ceiling;
      this.layer.style.clipPath = `inset(${world.ceiling}px 0 0)`;
    }

    // Not in the middle of a blink either.
    if (!brain.resting || pose.face.open < 0.9) this.lastMove = now;
    if (idle && now - this.lastMove > CALM) this.sleep();
    else this.frame = requestAnimationFrame(this.next);
  };
}

interface MascotStageProps {
  /** Must stay the same object, as he starts over with new ones. */
  settings: Readonly<MascotSettings>;
}

/**
 * The layer Max lives in. It covers the screen, but only his own body takes
 * touches. It stays mounted from page to page, so he doesn't start over.
 */
export default function MascotStage({ settings }: MascotStageProps) {
  const layerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const areaRef = useRef<HTMLDivElement>(null);
  const hideButtonRef = useRef<HTMLButtonElement>(null);
  const t = useTranslations();
  const { events } = useRouter();
  const platform = usePlatform();
  const height =
    platform === 'mobile' ? settings.heightPhone : settings.heightDesktop;

  useEffect(() => {
    let show: Show | null = null;
    let gone = false;
    let loading = false;
    const load = async () => {
      if (loading) return;
      loading = true;
      try {
        const sheet = await loadMax();
        if (gone) return;
        show = new Show(
          layerRef.current!,
          canvasRef.current!,
          areaRef.current!,
          hideButtonRef.current!,
          sheet,
          settings,
          height,
        );
      } catch {
        // No picture, no Max, until the next page tries again. Nobody needs to
        // hear about it.
      } finally {
        loading = false;
      }
    };
    const pageChanged = () => {
      if (show) show.pageChanged();
      else load();
    };
    load();
    events.on('routeChangeComplete', pageChanged);
    return () => {
      gone = true;
      events.off('routeChangeComplete', pageChanged);
      show?.stop();
    };
  }, [events, settings, height]);

  // `Touch` moves and shows the area and the button.
  return (
    <>
      <div
        ref={layerRef}
        aria-hidden
        data-testid="mascot"
        style={{
          position: 'fixed',
          inset: 0,
          zIndex: Z_INDEX,
          overflow: 'hidden',
          pointerEvents: 'none',
        }}
      >
        <canvas
          ref={canvasRef}
          width={0}
          height={0}
          style={{ position: 'absolute', top: 0, left: 0 }}
        />
        <div
          ref={areaRef}
          data-testid="mascot-touch"
          style={{
            position: 'absolute',
            top: 0,
            left: 0,
            visibility: 'hidden',
            pointerEvents: 'auto',
            touchAction: 'none',
            userSelect: 'none',
            WebkitUserSelect: 'none',
            WebkitTouchCallout: 'none',
            WebkitTapHighlightColor: 'transparent',
            cursor: 'grab',
          }}
        />
      </div>
      {/* Outside the layer, which screen readers don't see. */}
      <button
        ref={hideButtonRef}
        type="button"
        aria-label={t('mascotHide')}
        onClick={() => setMascotHidden(true)}
        style={{
          position: 'fixed',
          top: 0,
          left: 0,
          zIndex: Z_INDEX,
          visibility: 'hidden',
          width: HIDE_BUTTON,
          height: HIDE_BUTTON,
          padding: 8,
          border: 0,
          background: 'none',
          touchAction: 'manipulation',
          cursor: 'pointer',
        }}
      >
        <svg viewBox="0 0 28 28" width="28" height="28" aria-hidden>
          <circle cx="14" cy="14" r="13" fill="#221d1d" stroke="#fff" />
          <path d="M9.5 9.5l9 9m0-9l-9 9" stroke="#fff" strokeWidth="2" />
        </svg>
      </button>
    </>
  );
}
