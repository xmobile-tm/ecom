import { TK_MONTHS_SHORT } from '@/pages/lib/constants';
import { Platform } from '@/pages/lib/PlatformContext';

const pad = (value: number) => String(value).padStart(2, '0');

// Browsers have no Turkmen date data and would fall back to their own
// language, so tk and ch (the Charjew dialect) are written by hand.
const formatTurkmen = (d: Date, platform: Platform, withTime: boolean) => {
  const day =
    platform === 'mobile'
      ? `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()}`
      : `${d.getDate()} ${TK_MONTHS_SHORT[d.getMonth()]} ${d.getFullYear()}`;
  return withTime ? `${day}, ${pad(d.getHours())}:${pad(d.getMinutes())}` : day;
};

/** An order date in the site language: numeric on phones, month name on web. */
export const formatDate = (
  date: Date | string | null | undefined,
  platform: Platform,
  locale: string | undefined,
  { withTime = true }: { withTime?: boolean } = {},
) => {
  if (!date) return '-';
  const d = new Date(date);
  if (locale === 'tk' || locale === 'ch') {
    return formatTurkmen(d, platform, withTime);
  }
  const isMobile = platform === 'mobile';
  let intlLocale = 'ru-RU';
  if (locale === 'tr') intlLocale = 'tr-TR';
  if (locale === 'en') intlLocale = isMobile ? 'en-GB' : 'en-US';
  return d.toLocaleDateString(intlLocale, {
    day: isMobile ? '2-digit' : 'numeric',
    month: isMobile ? '2-digit' : 'short',
    year: 'numeric',
    ...(withTime && { hour: '2-digit', minute: '2-digit' }),
  });
};
