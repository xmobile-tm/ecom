import { saleClasses } from '@/styles/classMaps/components/sale';
import { fontClassName } from '@/styles/theme';

interface SaleBadgeProps {
  percent: number;
  size: keyof typeof saleClasses.percent.size;
  /** The shiny, larger product-card look for a big sale. */
  big?: boolean;
}

export default function SaleBadge({ percent, size, big }: SaleBadgeProps) {
  const classes = big ? saleClasses.bigBadge : saleClasses.percent;
  return (
    <span
      className={`${fontClassName.className} ${classes.base} ${classes.size[size]}`}
    >
      {`-${percent}%`}
    </span>
  );
}
