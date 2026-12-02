import { Platform } from '@/pages/lib/PlatformContext';
import { saleClasses } from '@/styles/classMaps/components/sale';
import { fontClassName } from '@/styles/theme';
import { ArrowDown } from 'lucide-react';

interface SmallSaleSignProps {
  percent: number;
  platform: Platform;
  /** Tooltip, e.g. to say the drop belongs to another model. */
  title?: string;
}

// Calm "value dropped" sign for a small sale: a green down arrow and the percent.
export default function SmallSaleSign({
  percent,
  platform,
  title,
}: SmallSaleSignProps) {
  const classes = saleClasses.smallSign;
  return (
    <span
      data-testid="small-sale-sign"
      title={title}
      className={`${fontClassName.className} ${classes.base} ${classes.size[platform]}`}
    >
      <ArrowDown aria-hidden className={classes.icon[platform]} />
      {`-${percent}%`}
    </span>
  );
}
