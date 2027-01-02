export const BANNER_MOBILE_WIDTH = 1080;

/**
 * Companion path for the 1080px mobile copy stored beside a banner image.
 * Uses string slicing instead of `path.join` so POSIX paths keep forward
 * slashes even when built or tested on Windows.
 */
export function bannerMobilePath(storedPath: string): string {
  const slashIdx = Math.max(
    storedPath.lastIndexOf('/'),
    storedPath.lastIndexOf('\\'),
  );
  const dir = slashIdx >= 0 ? storedPath.slice(0, slashIdx + 1) : '';
  const base = slashIdx >= 0 ? storedPath.slice(slashIdx + 1) : storedPath;
  const dotIdx = base.lastIndexOf('.');
  const stem = dotIdx > 0 ? base.slice(0, dotIdx) : base;
  return `${dir}${stem}-mobile.webp`;
}
