import { useMascotHidden } from '@/pages/lib/mascot/choice';
import {
  canMascotAppear,
  useMascotSettings,
} from '@/pages/lib/mascot/useMascotSettings';
import { useUserContext } from '@/pages/lib/UserContext';
import useMediaQuery from '@mui/material/useMediaQuery';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/router';
import { useEffect, useState } from 'react';

// His code and picture are fetched only when he is actually shown. This file is
// in the bundle of every page, so keep what it imports small.
const MascotStage = dynamic(() => import('./MascotStage'), { ssr: false });

/** Where he lives. Any other page, also a new one, is without him. */
const PAGES = new Set([
  '/',
  '/category',
  '/category/[slug]',
  '/product-category/[categorySlug]',
  '/product',
  '/product/[slug]',
  '/sale',
  '/favorites',
  '/cart',
]);

/** True once the page has loaded and the browser has nothing better to do. */
function usePageIdle() {
  const [idle, setIdle] = useState(false);
  useEffect(() => {
    let stopWaiting: () => void = () => undefined;
    const waitForIdle = () => {
      const done = () => setIdle(true);
      // Safari doesn't have it.
      if ('requestIdleCallback' in window) {
        const id = window.requestIdleCallback(done, { timeout: 5000 });
        stopWaiting = () => window.cancelIdleCallback(id);
      } else {
        const id = setTimeout(done, 1000);
        stopWaiting = () => clearTimeout(id);
      }
    };
    if (document.readyState === 'complete') waitForIdle();
    else window.addEventListener('load', waitForIdle, { once: true });
    return () => {
      window.removeEventListener('load', waitForIdle);
      stopWaiting();
    };
  }, []);
  return idle;
}

/** Decides whether Max, the character that lives on the shop's pages, is shown. */
export default function Mascot() {
  const { pathname } = useRouter();
  const { user } = useUserContext();
  const idle = usePageIdle();
  const hidden = useMascotHidden();
  const reducedMotion = useMediaQuery('(prefers-reduced-motion: reduce)', {
    defaultMatches: true,
  });

  // First everything that needs no network.
  const wanted = idle && PAGES.has(pathname) && !hidden && !reducedMotion;
  const config = useMascotSettings(wanted);
  if (!canMascotAppear(config, user?.grade)) return null;
  return <MascotStage settings={config.settings} />;
}
