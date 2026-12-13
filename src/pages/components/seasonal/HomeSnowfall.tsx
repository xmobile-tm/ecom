import { useSeasonalEvent } from '@/pages/lib/hooks/useSeasonalEvent';
import dynamic from 'next/dynamic';
import { useEffect, useState } from 'react';

// Its code is fetched only when snow is actually shown.
const Snowfall = dynamic(() => import('./Snowfall'), { ssr: false });

/** Snow on the home page during New Year, unless the device asks for less motion. */
export default function HomeSnowfall() {
  const event = useSeasonalEvent();
  const [reducedMotion, setReducedMotion] = useState(true);

  useEffect(() => {
    setReducedMotion(
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false,
    );
  }, []);

  if (event !== 'new-year' || reducedMotion) return null;
  return <Snowfall />;
}
