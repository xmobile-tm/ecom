import { type TouchEvent, useCallback, useEffect, useRef } from 'react';

export const LONG_PRESS_MS = 450;
const MOVE_TOLERANCE_PX = 10;

/** Calls onLongPress when a finger rests in place; scrolling cancels it. */
export function useLongPress(onLongPress?: () => void) {
  const timerRef = useRef<ReturnType<typeof setTimeout>>();
  const startRef = useRef({ x: 0, y: 0 });
  const callbackRef = useRef(onLongPress);
  callbackRef.current = onLongPress;

  const cancel = useCallback(() => clearTimeout(timerRef.current), []);
  useEffect(() => cancel, [cancel]);

  const onTouchStart = useCallback(
    (e: TouchEvent) => {
      cancel();
      if (!callbackRef.current || e.touches.length !== 1) return;
      startRef.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
      timerRef.current = setTimeout(
        () => callbackRef.current?.(),
        LONG_PRESS_MS,
      );
    },
    [cancel],
  );
  const onTouchMove = useCallback(
    (e: TouchEvent) => {
      const touch = e.touches[0];
      if (
        !touch ||
        Math.abs(touch.clientX - startRef.current.x) > MOVE_TOLERANCE_PX ||
        Math.abs(touch.clientY - startRef.current.y) > MOVE_TOLERANCE_PX
      ) {
        cancel();
      }
    },
    [cancel],
  );

  return { onTouchStart, onTouchMove, onTouchEnd: cancel };
}
