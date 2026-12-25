import { CSSProperties, useState } from 'react';

interface Flake {
  left: number;
  size: number;
  fall: number;
  delay: number;
  sway: 1 | 2 | 3;
  swayTime: number;
  alpha: number;
  /** Index into the six-crystal sprite, or null for a soft distant dot. */
  crystal: number | null;
}

/** About 30 flakes on a phone, up to 48 on a wide screen. */
export const flakeCount = (width: number) =>
  Math.round(Math.min(48, Math.max(20, width / 13)));

const makeFlake = (): Flake => {
  // Two in five are near crystals; the rest are small far-off dots.
  const crystal = Math.random() < 0.4 ? Math.floor(Math.random() * 6) : null;
  const size =
    crystal === null ? 3 + Math.random() * 4 : 11 + Math.random() * 10;
  // Nearer (bigger) flakes fall faster.
  const fall =
    crystal === null ? 14 + Math.random() * 6 : 8 + Math.random() * 5;
  return {
    left: Math.random() * 100,
    size,
    fall,
    // A negative delay starts each flake part-way down, so the screen is
    // already snowing on load instead of the first flakes arriving together.
    delay: -Math.random() * fall,
    sway: (1 + Math.floor(Math.random() * 3)) as Flake['sway'],
    swayTime: 2.5 + Math.random() * 3,
    alpha: crystal === null ? 0.5 + Math.random() * 0.3 : 0.85,
    crystal,
  };
};

const flakeStyle = (flake: Flake): CSSProperties => ({
  width: flake.size,
  height: flake.size,
  opacity: flake.alpha,
  animationName: `seasonal-snow-sway-${flake.sway}`,
  animationDuration: `${flake.swayTime}s`,
  ...(flake.crystal !== null && {
    backgroundPositionX: `${flake.crystal * 20}%`,
  }),
});

/**
 * Light snowfall over the whole viewport. Each flake is a CSS transform
 * animation, which the browser runs off the main thread, so it costs the page
 * next to nothing and pauses by itself in a background tab. Taps pass through
 * and it sits under dialogs. Styles: `.seasonal-snow*` in globals.css.
 */
export default function Snowfall() {
  // Loaded with ssr: false, so the random layout never has to hydrate.
  const [flakes] = useState(() =>
    Array.from({ length: flakeCount(window.innerWidth) }, makeFlake),
  );

  return (
    <div className="seasonal-snow" aria-hidden>
      {flakes.map((flake, index) => (
        <span
          // The list never changes after mount.
          // eslint-disable-next-line react/no-array-index-key
          key={index}
          className="seasonal-snow-fall"
          style={{
            left: `${flake.left}%`,
            animationDuration: `${flake.fall}s`,
            animationDelay: `${flake.delay}s`,
          }}
        >
          <span
            className={`seasonal-snow-flake ${
              flake.crystal === null
                ? 'seasonal-snow-dot'
                : 'seasonal-snow-crystal'
            }`}
            style={flakeStyle(flake)}
          />
        </span>
      ))}
    </div>
  );
}
