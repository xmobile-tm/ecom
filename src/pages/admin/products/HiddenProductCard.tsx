import type { OverviewHiddenProduct } from '@/lib/adminOverviewTypes';
import { parseName } from '@/pages/lib/utils';
import { fontClassName, hairline, navy } from '@/styles/theme';
import ImageNotSupportedOutlinedIcon from '@mui/icons-material/ImageNotSupportedOutlined';
import { Box, Typography } from '@mui/material';

/** Compact product card: photo (or an icon when there is none), name, price. */
export default function HiddenProductCard({
  item,
  locale,
  onEdit,
}: {
  item: OverviewHiddenProduct;
  locale: string;
  onEdit: (productId: string) => void;
}) {
  return (
    <Box
      component="button"
      type="button"
      onClick={() => onEdit(item.id)}
      data-testid="hidden-product-card"
      sx={{
        display: 'flex',
        flexDirection: 'column',
        gap: 0.75,
        p: 1,
        minWidth: 0,
        width: '100%',
        font: 'inherit',
        textAlign: 'left',
        cursor: 'pointer',
        borderRadius: 2.5,
        border: `1px solid ${hairline}`,
        color: 'inherit',
        backgroundColor: '#fff',
        transition: 'box-shadow .15s, transform .15s',
        '&:hover': {
          boxShadow: '0 4px 14px rgba(32,22,110,.12)',
          transform: 'translateY(-1px)',
        },
      }}
    >
      <Box
        sx={{
          aspectRatio: '1 / 1',
          borderRadius: 2,
          overflow: 'hidden',
          backgroundColor: '#F5F5F8',
          display: 'grid',
          placeItems: 'center',
        }}
      >
        {item.imageUrl ? (
          <Box
            component="img"
            src={item.imageUrl}
            alt=""
            loading="lazy"
            sx={{ width: '100%', height: '100%', objectFit: 'cover' }}
          />
        ) : (
          <ImageNotSupportedOutlinedIcon
            data-testid="hidden-product-card-noimage"
            sx={{ fontSize: 40, color: '#b9b8c6' }}
          />
        )}
      </Box>
      <Typography
        className={fontClassName.className}
        sx={{
          fontSize: 13,
          lineHeight: 1.25,
          display: '-webkit-box',
          WebkitLineClamp: 2,
          WebkitBoxOrient: 'vertical',
          overflow: 'hidden',
          minHeight: '2.5em',
        }}
      >
        {parseName(item.name, locale) || item.name}
      </Typography>
      {item.price != null && (
        <Typography
          className={fontClassName.className}
          sx={{ fontSize: 12.5, fontWeight: 700, color: navy }}
        >
          {item.price} TMT
        </Typography>
      )}
    </Box>
  );
}
