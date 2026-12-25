import { ReactNode } from 'react';

/*
 * Both render always and stay hidden until <html data-event> turns them on in
 * globals.css, so the page looks right from the first paint with no React
 * state involved.
 */

/** Wraps the header logo so an event can swap in its festive version. */
export function SeasonalLogo({ children }: { children: ReactNode }) {
  return (
    <span className="seasonal-logo relative inline-flex flex-shrink-0">
      {children}
      <span className="seasonal-logo-art" aria-hidden />
    </span>
  );
}

/**
 * A string of lights along the top edge of a `relative` header row. The row
 * also takes `seasonal-lights-host-mobile` or `-web`, which makes room for it.
 */
export function SeasonalLights() {
  return (
    <span className="seasonal-lights" aria-hidden>
      <span className="seasonal-lights-glow" />
      <span className="seasonal-lights-glow seasonal-lights-glow-b" />
      <span className="seasonal-lights-string" />
    </span>
  );
}
