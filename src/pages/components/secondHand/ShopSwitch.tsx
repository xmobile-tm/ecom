import { usePlatform } from '@/pages/lib/PlatformContext';
import { fontClassName } from '@/styles/theme';
import { useTranslations } from 'next-intl';
import Link from 'next/link';

export interface ShopSwitchProps {
  active: 'new' | 'secondHand';
}

export default function ShopSwitch({ active }: ShopSwitchProps) {
  const platform = usePlatform();
  const t = useTranslations();

  if (platform !== 'mobile') return null;

  const base =
    'h-full flex items-center justify-center text-[14px] font-semibold transition-colors';
  const on = 'bg-navy text-white';
  const off = 'text-ink hover:bg-white/60';

  return (
    <nav
      role="navigation"
      aria-label={t('secondHand')}
      className="w-full h-[44px] grid grid-cols-2 rounded-[12px] bg-fill border border-hairline overflow-hidden"
    >
      <Link
        href="/"
        aria-current={active === 'new' ? 'page' : undefined}
        className={`${fontClassName.className} ${base} ${
          active === 'new' ? on : off
        }`}
      >
        {t('secondHandNew')}
      </Link>
      <Link
        href="/second-hand"
        aria-current={active === 'secondHand' ? 'page' : undefined}
        className={`${fontClassName.className} ${base} ${
          active === 'secondHand' ? on : off
        }`}
      >
        {t('secondHandSwitch')}
      </Link>
    </nav>
  );
}
