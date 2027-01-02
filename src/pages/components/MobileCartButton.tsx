import CountBadge from '@/pages/components/CountBadge';
import { useCartContext } from '@/pages/lib/CartContext';
import { usePlatform } from '@/pages/lib/PlatformContext';
import { appbarClasses } from '@/styles/classMaps/components/appbar';
import { ShoppingCart } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';

interface MobileCartButtonProps {
  variant?: 'soft' | 'raised';
  className?: string;
}

export default function MobileCartButton({
  variant = 'raised',
  className,
}: MobileCartButtonProps) {
  const platform = usePlatform();
  const { cartCount } = useCartContext();
  const t = useTranslations();

  if (platform !== 'mobile') return null;

  const variantClass =
    variant === 'soft'
      ? `${appbarClasses.notificationButton.mobile} flex-shrink-0`
      : appbarClasses.backButtonCircle.mobile;

  return (
    <Link
      href="/cart"
      aria-label={t('cart')}
      title={t('cart')}
      className={className ? `${variantClass} ${className}` : variantClass}
    >
      <CountBadge count={cartCount}>
        <ShoppingCart size={20} className="text-navy" />
      </CountBadge>
    </Link>
  );
}
