import { X_MOBILE_RELAY_DOMAIN } from '@/pages/lib/constants';

type NetworkInformation = { saveData?: boolean; effectiveType?: string };

/**
 * Whether product links may prefetch their page as they scroll into view.
 *
 * Next.js prefetches the page data of every link on screen: scrolling a
 * product grid downloads dozens of product pages nobody opens. Fine on a fast
 * connection, but on the relay (VPN users in TM, every request crossing a
 * throttled link) and on slow or data-saving connections it crowds out what
 * the user actually asked for. There the page loads on tap instead.
 * `navigator.connection` is missing on iOS; the relay check covers the app there.
 */
export function linkPrefetchAllowed(): boolean {
  if (typeof window === 'undefined') return true;
  const host = window.location.hostname.replace(/^www\./, '');
  if (host === X_MOBILE_RELAY_DOMAIN) return false;
  const connection = (
    navigator as Navigator & { connection?: NetworkInformation }
  ).connection;
  if (connection?.saveData) return false;
  return !['slow-2g', '2g', '3g'].includes(connection?.effectiveType ?? '');
}
