import {
  SEASONAL_EVENT_ATTRIBUTE,
  SEASONAL_EVENTS,
  SeasonalEventId,
} from '@/lib/seasonal/events';
import { useEffect, useState } from 'react';

/**
 * The event the <head> script marked on <html>, or null. Read after mount, so
 * the server render and hydration always see null and never mismatch.
 */
export function useSeasonalEvent(): SeasonalEventId | null {
  const [event, setEvent] = useState<SeasonalEventId | null>(null);
  useEffect(() => {
    const marked = document.documentElement.getAttribute(
      SEASONAL_EVENT_ATTRIBUTE,
    );
    setEvent(SEASONAL_EVENTS.find(({ id }) => id === marked)?.id ?? null);
  }, []);
  return event;
}
