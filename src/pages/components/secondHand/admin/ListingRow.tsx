import { conditionKey } from '@/lib/secondHand/fields';
import type { SecondHandAdminItem } from '@/lib/secondHand/types';
import {
  getProductMediaUrl,
  PRODUCT_IMAGE_FALLBACK,
} from '@/pages/lib/mediaUrls';
import { fontClassName, hairline, ink, muted, navy, red } from '@/styles/theme';
import { Box, Button, Chip, Typography } from '@mui/material';
import {
  CheckCircle2,
  Pencil,
  RefreshCw,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { StatusAction } from './api';

type ChipColor = 'default' | 'success' | 'warning' | 'info' | 'error';

function statusBadge(item: SecondHandAdminItem): {
  labelKey: string;
  color: ChipColor;
} {
  if (item.isExpired) {
    return { labelKey: 'secondHandStatusEXPIRED', color: 'warning' };
  }
  if (item.status === 'ACTIVE') {
    return { labelKey: 'secondHandStatusACTIVE', color: 'success' };
  }
  if (item.status === 'SOLD') {
    return { labelKey: 'secondHandStatusSOLD', color: 'default' };
  }
  if (item.status === 'WAITING') {
    return { labelKey: 'secondHandStatusWAITING', color: 'info' };
  }
  return { labelKey: 'secondHandStatusREJECTED', color: 'error' };
}

function formatExpiryDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleDateString();
}

export default function ListingRow({
  item,
  isDesktop,
  busy = false,
  onEdit,
  onStatusAction,
  onDelete,
}: {
  item: SecondHandAdminItem;
  isDesktop: boolean;
  busy?: boolean;
  onEdit: (target: SecondHandAdminItem) => void;
  onStatusAction: (target: SecondHandAdminItem, action: StatusAction) => void;
  onDelete: (target: SecondHandAdminItem) => void;
}) {
  const t = useTranslations();

  const firstPhoto = item.imgUrls[0] ?? item.imgUrl;
  const imgSrc =
    getProductMediaUrl('bad', firstPhoto) ?? PRODUCT_IMAGE_FALLBACK;
  const title = item.brandName ? `${item.brandName} ${item.model}` : item.model;
  const badge = statusBadge(item);
  const isLiveActive = item.status === 'ACTIVE' && !item.isExpired;
  const canRenew = item.seller === 'PRIVATE' && isLiveActive;

  const sellerParts = [
    item.sellerName,
    item.sellerPhone,
    item.sellerCity,
  ].filter(Boolean);

  const actionButtonSx = {
    textTransform: 'none',
    minHeight: 44,
    minWidth: 44,
    borderRadius: '10px',
    fontSize: 13,
    fontWeight: 600,
    px: 1.5,
  };

  const actions = (
    <Box className="flex flex-row flex-wrap items-center gap-1.5">
      <Button
        variant="outlined"
        size="small"
        disabled={busy}
        startIcon={<Pencil size={16} />}
        onClick={() => onEdit(item)}
        className={fontClassName.className}
        sx={{ ...actionButtonSx, borderColor: hairline, color: ink }}
      >
        {t('edit')}
      </Button>

      {isLiveActive ? (
        <Button
          variant="outlined"
          size="small"
          disabled={busy}
          startIcon={<CheckCircle2 size={16} />}
          onClick={() => onStatusAction(item, 'sold')}
          className={fontClassName.className}
          sx={{ ...actionButtonSx, borderColor: navy, color: navy }}
        >
          {t('secondHandMarkSold')}
        </Button>
      ) : (
        <Button
          variant="outlined"
          size="small"
          disabled={busy}
          startIcon={<RotateCcw size={16} />}
          onClick={() => onStatusAction(item, 'activate')}
          className={fontClassName.className}
          sx={{ ...actionButtonSx, borderColor: navy, color: navy }}
        >
          {t('secondHandActivate')}
        </Button>
      )}

      {canRenew && (
        <Button
          variant="outlined"
          size="small"
          disabled={busy}
          startIcon={<RefreshCw size={16} />}
          onClick={() => onStatusAction(item, 'renew')}
          className={fontClassName.className}
          sx={{ ...actionButtonSx, borderColor: hairline, color: ink }}
        >
          {t('secondHandRenew')}
        </Button>
      )}

      <Button
        variant="outlined"
        size="small"
        disabled={busy}
        startIcon={<Trash2 size={16} />}
        onClick={() => onDelete(item)}
        className={fontClassName.className}
        sx={{
          ...actionButtonSx,
          borderColor: hairline,
          color: red,
          '&:hover': { borderColor: red, bgcolor: '#FDECEE' },
        }}
      >
        {t('delete')}
      </Button>
    </Box>
  );

  if (isDesktop) {
    return (
      <Box
        sx={{
          display: 'flex',
          flexDirection: 'row',
          alignItems: 'center',
          gap: 2,
          p: 1.75,
          bgcolor: '#fff',
          border: `1px solid ${hairline}`,
          borderRadius: '14px',
        }}
      >
        <Box
          component="img"
          src={imgSrc}
          alt={title}
          onError={(event) => {
            event.currentTarget.onerror = null;
            event.currentTarget.src = PRODUCT_IMAGE_FALLBACK;
          }}
          sx={{
            width: 68,
            height: 68,
            borderRadius: '10px',
            objectFit: 'cover',
            flexShrink: 0,
            bgcolor: '#F5F5F8',
          }}
        />

        <Box sx={{ minWidth: 0, flex: '1 1 220px' }}>
          <Typography
            className={fontClassName.className}
            noWrap
            sx={{ fontSize: 15, fontWeight: 700, color: ink }}
          >
            {title}
          </Typography>
          <Box className="flex flex-row items-center gap-2 flex-wrap mt-0.5">
            <Typography
              className={fontClassName.className}
              sx={{ fontSize: 13, color: muted }}
            >
              {t(conditionKey(item.condition))}
            </Typography>
            <Chip size="small" label={t(badge.labelKey)} color={badge.color} />
            {item.seller === 'PRIVATE' && item.expiresAt && (
              <Typography
                className={fontClassName.className}
                sx={{ fontSize: 12, color: muted }}
              >
                {t('secondHandExpires', {
                  date: formatExpiryDate(item.expiresAt),
                })}
              </Typography>
            )}
          </Box>
        </Box>

        <Box sx={{ minWidth: 110, textAlign: 'right', flexShrink: 0 }}>
          <Typography
            className={fontClassName.className}
            sx={{ fontSize: 15, fontWeight: 700, color: navy }}
          >
            {item.priceTmt.toLocaleString()} {t('manat')}
          </Typography>
        </Box>

        <Box sx={{ minWidth: 190, maxWidth: 260, flex: '0 1 240px' }}>
          <Typography
            className={fontClassName.className}
            sx={{ fontSize: 13, fontWeight: 600, color: ink }}
          >
            {item.seller === 'XMOBILE'
              ? t('secondHandSoldByXmobile')
              : t('secondHandPrivateSeller')}
          </Typography>
          {item.seller === 'PRIVATE' && sellerParts.length > 0 && (
            <Typography
              className={fontClassName.className}
              sx={{ fontSize: 12, color: muted }}
            >
              {sellerParts.join(' · ')}
            </Typography>
          )}
        </Box>

        <Box sx={{ flexShrink: 0 }}>{actions}</Box>
      </Box>
    );
  }

  return (
    <Box
      sx={{
        display: 'flex',
        flexDirection: 'column',
        gap: 1.5,
        p: 1.75,
        bgcolor: '#fff',
        border: `1px solid ${hairline}`,
        borderRadius: '14px',
      }}
    >
      <Box className="flex flex-row gap-3">
        <Box
          component="img"
          src={imgSrc}
          alt={title}
          onError={(event) => {
            event.currentTarget.onerror = null;
            event.currentTarget.src = PRODUCT_IMAGE_FALLBACK;
          }}
          sx={{
            width: 76,
            height: 76,
            borderRadius: '10px',
            objectFit: 'cover',
            flexShrink: 0,
            bgcolor: '#F5F5F8',
          }}
        />
        <Box className="flex flex-col gap-0.5 flex-1 min-w-0">
          <Box className="flex flex-row items-start justify-between gap-2">
            <Typography
              className={fontClassName.className}
              sx={{ fontSize: 15, fontWeight: 700, color: ink }}
            >
              {title}
            </Typography>
            <Chip
              size="small"
              label={t(badge.labelKey)}
              color={badge.color}
              sx={{ flexShrink: 0 }}
            />
          </Box>
          <Typography
            className={fontClassName.className}
            sx={{ fontSize: 15, fontWeight: 700, color: navy }}
          >
            {item.priceTmt.toLocaleString()} {t('manat')}
          </Typography>
          <Typography
            className={fontClassName.className}
            sx={{ fontSize: 13, color: muted }}
          >
            {t(conditionKey(item.condition))}
          </Typography>
          <Typography
            className={fontClassName.className}
            sx={{ fontSize: 13, color: ink }}
          >
            {item.seller === 'XMOBILE'
              ? t('secondHandSoldByXmobile')
              : t('secondHandPrivateSeller')}
            {item.seller === 'PRIVATE' && sellerParts.length > 0
              ? ` · ${sellerParts.join(', ')}`
              : ''}
          </Typography>
          {item.seller === 'PRIVATE' && item.expiresAt && (
            <Typography
              className={fontClassName.className}
              sx={{ fontSize: 12, color: muted }}
            >
              {t('secondHandExpires', {
                date: formatExpiryDate(item.expiresAt),
              })}
            </Typography>
          )}
        </Box>
      </Box>

      {actions}
    </Box>
  );
}
