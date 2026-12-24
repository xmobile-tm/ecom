/**
 * Site decorations that switch on by the calendar and come back every year,
 * with no database or deploy involved.
 *
 * `start` and `end` are inclusive 'MM-DD' days in Ashgabat time. A range whose
 * end comes before its start runs over New Year (e.g. '12-15' to '01-07').
 *
 * Holidays that follow the lunar calendar (Gurban, Oraza) move every year and
 * can't be written as a fixed 'MM-DD' range.
 */
export const SEASONAL_EVENTS = [
  { id: 'new-year', start: '12-15', end: '01-07' },
] as const;

export type SeasonalEventId = (typeof SEASONAL_EVENTS)[number]['id'];

/** Asia/Ashgabat is UTC+05:00 all year (no DST). */
const ASHGABAT_OFFSET_MS = 5 * 60 * 60 * 1000;

/** `<html data-event="new-year">` is what the decorations' CSS keys on. */
export const SEASONAL_EVENT_ATTRIBUTE = 'data-event';

/** `?event=new-year` previews an event out of season; `?event=off` hides it. */
export const SEASONAL_PREVIEW_PARAM = 'event';

const dayKey = (mmdd: string) => Number(mmdd.replace('-', ''));

export function activeSeasonalEvent(now: Date): SeasonalEventId | null {
  const local = new Date(now.getTime() + ASHGABAT_OFFSET_MS);
  const today = (local.getUTCMonth() + 1) * 100 + local.getUTCDate();
  const match = SEASONAL_EVENTS.find(({ start, end }) => {
    const from = dayKey(start);
    const to = dayKey(end);
    return from <= to
      ? today >= from && today <= to
      : today >= from || today <= to;
  });
  return match?.id ?? null;
}

/** The event to show, honouring a `?event=` preview in the page's query string. */
export function resolveSeasonalEvent(
  now: Date,
  search: string,
): SeasonalEventId | null {
  const preview = new URLSearchParams(search).get(SEASONAL_PREVIEW_PARAM);
  if (preview === 'off') return null;
  const previewed = SEASONAL_EVENTS.find(({ id }) => id === preview);
  return previewed ? previewed.id : activeSeasonalEvent(now);
}

/**
 * Inline script for `_document`'s <head>: it marks <html> before the first
 * paint, so a static or cached page never flashes undecorated. It repeats
 * `resolveSeasonalEvent` in plain ES5; tests/unit/lib/seasonalEvents.test.ts
 * keeps the two in step.
 */
export const SEASONAL_EVENT_SCRIPT = `(function(){try{var E=${JSON.stringify(
  SEASONAL_EVENTS,
)},p=new URLSearchParams(location.search).get(${JSON.stringify(
  SEASONAL_PREVIEW_PARAM,
)}),id=null,i,s,e,k,t;if(p!=='off'){for(i=0;i<E.length;i++)if(E[i].id===p)id=p;if(!id){t=new Date(Date.now()+${ASHGABAT_OFFSET_MS});k=(t.getUTCMonth()+1)*100+t.getUTCDate();for(i=0;i<E.length&&!id;i++){s=+E[i].start.replace('-','');e=+E[i].end.replace('-','');if(s<=e?k>=s&&k<=e:k>=s||k<=e)id=E[i].id}}}if(id)document.documentElement.setAttribute(${JSON.stringify(
  SEASONAL_EVENT_ATTRIBUTE,
)},id)}catch(x){}})();`;
