import { useCallback, useRef, useState } from 'react';

/** A laid-out grid reports its columns as pixel widths ("230px 230px"). */
const TRACK = /^[\d.]+px$/;

/**
 * How many columns a CSS grid has right now, for grids whose count follows
 * the width (`auto-fill`). Put `probeRef` on an empty element with the grid's
 * classes: it takes no height, but its columns are laid out all the same.
 *
 * Measured as the probe is attached, so the count is right before the first
 * paint, and again whenever its width changes.
 */
export function useGridColumns(fallback: number) {
  const [columns, setColumns] = useState(fallback);
  const observerRef = useRef<ResizeObserver | null>(null);

  const probeRef = useCallback((node: HTMLElement | null) => {
    observerRef.current?.disconnect();
    observerRef.current = null;
    if (!node) return;
    const measure = () => {
      const tracks = window
        .getComputedStyle(node)
        .gridTemplateColumns.split(' ');
      if (tracks.every((track) => TRACK.test(track))) setColumns(tracks.length);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    observerRef.current = new ResizeObserver(measure);
    observerRef.current.observe(node);
  }, []);

  return { columns, probeRef };
}
