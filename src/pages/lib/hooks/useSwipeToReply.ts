import type { MouseEvent, RefObject, TouchEvent } from 'react';
import { useCallback, useEffect, useMemo, useRef } from 'react';

export const SWIPE_TRIGGER_PX = 56;
export const SWIPE_MAX_PX = 80;
export const SWIPE_SLOP_PX = 10;
export const SWIPE_EDGE_PX = 24;

const RESISTANCE_FACTOR = 0.35;
const RETURN_DURATION_MS = 180;
const CLICK_SUPPRESS_MS = 400;

export interface UseSwipeToReplyOptions {
  enabled: boolean;
  onReply: () => void;
}

export interface UseSwipeToReplyResult {
  rowRef: RefObject<HTMLDivElement>;
  contentRef: RefObject<HTMLDivElement>;
  iconRef: RefObject<HTMLDivElement>;
  handlers: {
    onTouchStart: (e: TouchEvent<HTMLDivElement>) => void;
    onTouchMove: (e: TouchEvent<HTMLDivElement>) => void;
    onTouchEnd: (e: TouchEvent<HTMLDivElement>) => void;
    onTouchCancel: (e: TouchEvent<HTMLDivElement>) => void;
    onClickCapture: (e: MouseEvent<HTMLDivElement>) => void;
  };
}

interface GestureState {
  active: boolean;
  touchId: number | undefined;
  startX: number;
  startY: number;
  axis: 'undecided' | 'horizontal' | 'rejected';
  armed: boolean;
  offset: number;
}

const initialGesture = (): GestureState => ({
  active: false,
  touchId: undefined,
  startX: 0,
  startY: 0,
  axis: 'undecided',
  armed: false,
  offset: 0,
});

function hasActiveTextSelection(): boolean {
  if (
    typeof window === 'undefined' ||
    typeof window.getSelection !== 'function'
  ) {
    return false;
  }
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed === true) {
    return false;
  }
  return selection.toString().length > 0;
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

function tryVibrate(ms: number): void {
  try {
    if (
      typeof navigator !== 'undefined' &&
      typeof navigator.vibrate === 'function'
    ) {
      navigator.vibrate(ms);
    }
  } catch {
    // Ignore missing or throwing vibration APIs.
  }
}

type SwipeTouchList = TouchEvent<HTMLDivElement>['touches'];
type SwipeTouch = SwipeTouchList[number];

function findTrackedTouch(
  touches: SwipeTouchList,
  touchId: number | undefined,
): SwipeTouch | undefined {
  if (touchId === undefined) return touches[0];
  for (let i = 0; i < touches.length; i += 1) {
    if (touches[i].identifier === touchId) {
      return touches[i];
    }
  }
  return touches[0];
}

function computeOffset(dx: number): number {
  const raw = Math.max(0, dx - SWIPE_SLOP_PX);
  if (raw <= SWIPE_TRIGGER_PX) {
    return raw;
  }
  const extra = raw - SWIPE_TRIGGER_PX;
  return Math.min(SWIPE_MAX_PX, SWIPE_TRIGGER_PX + extra * RESISTANCE_FACTOR);
}

export function useSwipeToReply({
  enabled,
  onReply,
}: UseSwipeToReplyOptions): UseSwipeToReplyResult {
  const rowRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const iconRef = useRef<HTMLDivElement>(null);

  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;
  const onReplyRef = useRef(onReply);
  onReplyRef.current = onReply;

  const gestureRef = useRef<GestureState>(initialGesture());
  const suppressClickRef = useRef(false);
  const returnTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clickTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearReturnTimer = useCallback(() => {
    if (returnTimerRef.current !== null) {
      clearTimeout(returnTimerRef.current);
      returnTimerRef.current = null;
    }
  }, []);

  const clearClickTimer = useCallback(() => {
    if (clickTimerRef.current !== null) {
      clearTimeout(clickTimerRef.current);
      clickTimerRef.current = null;
    }
  }, []);

  const clearInlineStyles = useCallback(() => {
    if (contentRef.current) {
      contentRef.current.style.transition = '';
      contentRef.current.style.transform = '';
    }
    if (iconRef.current) {
      iconRef.current.style.transition = '';
      iconRef.current.style.opacity = '';
      iconRef.current.style.transform = '';
    }
  }, []);

  const resetVisuals = useCallback(
    (animate: boolean) => {
      clearReturnTimer();
      if (!animate || prefersReducedMotion()) {
        clearInlineStyles();
        return;
      }

      if (contentRef.current) {
        contentRef.current.style.transition = `transform ${RETURN_DURATION_MS}ms ease-out`;
        contentRef.current.style.transform = 'translateX(0px)';
      }
      if (iconRef.current) {
        iconRef.current.style.transition = `opacity ${RETURN_DURATION_MS}ms ease-out, transform ${RETURN_DURATION_MS}ms ease-out`;
        iconRef.current.style.opacity = '0';
        iconRef.current.style.transform = 'scale(0.6)';
      }

      returnTimerRef.current = setTimeout(() => {
        returnTimerRef.current = null;
        clearInlineStyles();
      }, RETURN_DURATION_MS);
    },
    [clearInlineStyles, clearReturnTimer],
  );

  const armClickSuppression = useCallback(() => {
    suppressClickRef.current = true;
    clearClickTimer();
    clickTimerRef.current = setTimeout(() => {
      clickTimerRef.current = null;
      suppressClickRef.current = false;
    }, CLICK_SUPPRESS_MS);
  }, [clearClickTimer]);

  const finishGesture = useCallback(
    (allowReply: boolean) => {
      const gesture = gestureRef.current;
      if (!gesture.active) return;

      const wasHorizontal = gesture.axis === 'horizontal';
      const wasArmed = gesture.armed;
      const hadOffset = gesture.offset > 0;

      gestureRef.current = initialGesture();

      if (wasHorizontal) {
        armClickSuppression();
        resetVisuals(hadOffset);
      }

      if (allowReply && wasHorizontal && wasArmed && enabledRef.current) {
        onReplyRef.current();
      }
    },
    [armClickSuppression, resetVisuals],
  );

  useEffect(() => {
    if (!enabled && gestureRef.current.active) {
      finishGesture(false);
    }
  }, [enabled, finishGesture]);

  useEffect(
    () => () => {
      clearReturnTimer();
      clearClickTimer();
      gestureRef.current = initialGesture();
    },
    [clearClickTimer, clearReturnTimer],
  );

  const onTouchStart = useCallback(
    (e: TouchEvent<HTMLDivElement>) => {
      // A fresh touch starts a new interaction, so never swallow its tap.
      suppressClickRef.current = false;
      clearClickTimer();

      if (e.touches.length !== 1) {
        if (gestureRef.current.active) {
          finishGesture(false);
        }
        return;
      }

      if (!enabledRef.current) return;

      const touch = e.touches[0];
      const viewportWidth =
        typeof window !== 'undefined' ? window.innerWidth : 0;
      if (
        touch.clientX < SWIPE_EDGE_PX ||
        (viewportWidth > 0 && touch.clientX > viewportWidth - SWIPE_EDGE_PX)
      ) {
        return;
      }

      if (hasActiveTextSelection()) return;

      clearReturnTimer();
      clearInlineStyles();

      gestureRef.current = {
        active: true,
        touchId: touch.identifier,
        startX: touch.clientX,
        startY: touch.clientY,
        axis: 'undecided',
        armed: false,
        offset: 0,
      };
    },
    [clearClickTimer, clearInlineStyles, clearReturnTimer, finishGesture],
  );

  const onTouchMove = useCallback(
    (e: TouchEvent<HTMLDivElement>) => {
      const gesture = gestureRef.current;
      if (!gesture.active || gesture.axis === 'rejected') return;

      if (!enabledRef.current || e.touches.length !== 1) {
        finishGesture(false);
        return;
      }

      const touch = findTrackedTouch(e.touches, gesture.touchId);
      if (!touch) return;

      const dx = touch.clientX - gesture.startX;
      const dy = touch.clientY - gesture.startY;

      if (gesture.axis === 'undecided') {
        if (Math.abs(dx) < SWIPE_SLOP_PX && Math.abs(dy) < SWIPE_SLOP_PX) {
          return;
        }
        if (Math.abs(dy) > Math.abs(dx) || dx <= 0) {
          gesture.axis = 'rejected';
          return;
        }
        gesture.axis = 'horizontal';
      }

      const offset = computeOffset(dx);
      const nextArmed = offset >= SWIPE_TRIGGER_PX;

      if (nextArmed && !gesture.armed) {
        tryVibrate(10);
      }

      gesture.armed = nextArmed;
      gesture.offset = offset;

      if (contentRef.current) {
        contentRef.current.style.transition = 'none';
        contentRef.current.style.transform = `translateX(${offset}px)`;
      }
      if (iconRef.current) {
        const progress = Math.min(1, offset / SWIPE_TRIGGER_PX);
        const scale = nextArmed ? 1.1 : 0.6 + 0.4 * progress;
        iconRef.current.style.transition = 'none';
        iconRef.current.style.opacity = String(progress);
        iconRef.current.style.transform = `scale(${scale.toFixed(3)})`;
      }
    },
    [finishGesture],
  );

  const onTouchEnd = useCallback(() => {
    finishGesture(true);
  }, [finishGesture]);

  const onTouchCancel = useCallback(() => {
    finishGesture(false);
  }, [finishGesture]);

  const onClickCapture = useCallback(
    (e: MouseEvent<HTMLDivElement>) => {
      if (!suppressClickRef.current) return;
      suppressClickRef.current = false;
      clearClickTimer();
      e.preventDefault();
      e.stopPropagation();
    },
    [clearClickTimer],
  );

  const handlers = useMemo(
    () => ({
      onTouchStart,
      onTouchMove,
      onTouchEnd,
      onTouchCancel,
      onClickCapture,
    }),
    [onTouchStart, onTouchMove, onTouchEnd, onTouchCancel, onClickCapture],
  );

  return { rowRef, contentRef, iconRef, handlers };
}
