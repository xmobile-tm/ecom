import type {
  HiddenGroupReason,
  HiddenProductGroup,
} from '@/lib/adminOverviewTypes';
import { fontClassName, muted } from '@/styles/theme';
import { Box, Typography } from '@mui/material';
import { useTranslations } from 'next-intl';
import HiddenProductCard from './HiddenProductCard';

export const GROUP_TITLE_KEYS: Record<HiddenGroupReason, string> = {
  noPrice: 'adminOverviewHiddenNoPrice',
  noImage: 'adminOverviewHiddenNoImage',
  outOfStock: 'adminHiddenOutOfStock',
};

/** The three groups as card grids. Empty groups still show a short note. */
export default function HiddenProductGroups({
  groups,
  locale,
  onEdit,
}: {
  groups: HiddenProductGroup[];
  locale: string;
  onEdit: (productId: string) => void;
}) {
  const t = useTranslations();
  return (
    <Box className="flex flex-col gap-6">
      {groups.map((group) => (
        <Box key={group.reason} data-testid={`hidden-group-${group.reason}`}>
          <Typography
            component="h2"
            className={fontClassName.className}
            sx={{ fontSize: { xs: 16, md: 18 }, fontWeight: 700, mb: 1.5 }}
          >
            {t(GROUP_TITLE_KEYS[group.reason])} · {group.count}
          </Typography>
          {group.items.length === 0 ? (
            <Typography
              className={fontClassName.className}
              sx={{ fontSize: 14, color: muted }}
            >
              {t('adminHiddenEmpty')}
            </Typography>
          ) : (
            <Box
              sx={{
                display: 'grid',
                gap: { xs: 1, md: 1.5 },
                gridTemplateColumns: {
                  xs: 'repeat(2, minmax(0, 1fr))',
                  sm: 'repeat(auto-fill, minmax(140px, 1fr))',
                },
              }}
            >
              {group.items.map((item) => (
                <HiddenProductCard
                  key={item.id}
                  item={item}
                  locale={locale}
                  onEdit={onEdit}
                />
              ))}
            </Box>
          )}
        </Box>
      ))}
    </Box>
  );
}
