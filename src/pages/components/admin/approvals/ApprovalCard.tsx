import type { ApprovalCard as Card } from '@/lib/suggestions/apiTypes';
import ApprovalLines from '@/pages/components/admin/approvals/ApprovalLines';
import ApprovalPictures from '@/pages/components/admin/approvals/ApprovalPictures';
import { canCorrect } from '@/pages/components/admin/approvals/CorrectPanel';
import { useApprovalText } from '@/pages/components/admin/approvals/text';
import { usePlatform } from '@/pages/lib/PlatformContext';
import { formatDate } from '@/pages/orders/lib/utils';
import {
  Alert,
  Avatar,
  Box,
  Button,
  Checkbox,
  Chip,
  Paper,
  Stack,
  Typography,
} from '@mui/material';
import { useLocale, useTranslations } from 'next-intl';

export type ApprovalCardHandlers = {
  onApprove?: (card: Card) => void;
  onReject?: (card: Card) => void;
  onDismiss?: (card: Card) => void;
  onWithdraw?: (card: Card) => void;
  onCorrect?: (card: Card) => void;
  /** Giving it turns the bulk selection on. */
  onSelectChange?: (card: Card, selected: boolean) => void;
  /** An action is running: nothing can be pressed. */
  busy?: boolean;
};

export type ApprovalCardProps = ApprovalCardHandlers & {
  card: Card;
  selected?: boolean;
  /** A card it depends on still waits. */
  waitsForParent?: boolean;
  showPicture?: boolean;
};

const WRAP = { overflowWrap: 'anywhere' } as const;

/** Whether the card may be approved or rejected together with others. */
export const isSelectable = (card: Card): boolean =>
  (card.actions.approve || card.actions.reject) &&
  !card.isDeletion &&
  !card.needsConfirm;

const STATUS_COLORS: Partial<
  Record<Card['status'], 'success' | 'error' | 'warning' | 'info'>
> = {
  APPROVED: 'success',
  ALREADY_DONE: 'success',
  REJECTED: 'error',
  FAILED: 'error',
  OUTDATED: 'warning',
  APPLYING: 'info',
};

/** One suggestion, as plain words. Holds no state and fetches no lists. */
export default function ApprovalCard({
  card,
  selected = false,
  waitsForParent = false,
  showPicture = true,
  busy = false,
  onApprove,
  onReject,
  onDismiss,
  onWithdraw,
  onCorrect,
  onSelectChange,
}: ApprovalCardProps) {
  const t = useTranslations();
  const text = useApprovalText();
  const locale = useLocale();
  const platform = usePlatform();

  const date = (value: string, withTime = true) =>
    formatDate(value, platform, locale, { withTime });
  const name = text.name(card.itemName);
  const waiting = card.status === 'WAITING';
  const reason = text.rejectReason(card.reason);
  const failure = text.failureReason(card.failureReason);
  const authorMarker =
    (card.author.state === 'demoted' && 'approvalAuthorDemoted') ||
    (card.author.state === 'deleted' && 'approvalAuthorDeleted');

  // Reject first and approve last: left and right on a phone.
  const buttons = [
    {
      key: 'approvalActionReject',
      shown: card.actions.reject,
      handler: onReject,
      color: 'error' as const,
      variant: 'outlined' as const,
    },
    {
      key: 'approvalActionWithdraw',
      shown: card.actions.withdraw,
      handler: onWithdraw,
      color: 'inherit' as const,
      variant: 'outlined' as const,
    },
    {
      key: 'approvalActionDismiss',
      shown: card.actions.dismiss,
      handler: onDismiss,
      color: 'inherit' as const,
      variant: 'outlined' as const,
    },
    {
      key: 'approvalActionCorrect',
      shown: canCorrect(card),
      handler: onCorrect,
      color: 'primary' as const,
      variant: 'outlined' as const,
    },
    {
      key: 'approvalActionApprove',
      shown: card.actions.approve,
      handler: onApprove,
      color: 'success' as const,
      variant: 'contained' as const,
    },
  ].filter((button) => button.shown && button.handler);

  return (
    <Paper
      component="article"
      variant="outlined"
      sx={{
        p: 1.5,
        minWidth: 0,
        borderRadius: 2,
        ...(card.isDeletion && {
          borderColor: 'error.main',
          borderWidth: 2,
          bgcolor: '#fff5f5',
        }),
        ...(selected && { boxShadow: 3 }),
      }}
    >
      <Stack spacing={1.25}>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
          {onSelectChange && isSelectable(card) && (
            <Checkbox
              checked={selected}
              disabled={busy}
              onChange={(event) => onSelectChange(card, event.target.checked)}
              inputProps={{ 'aria-label': `${t('approvalSelect')}: ${name}` }}
              sx={{ width: 44, height: 44 }}
            />
          )}
          {showPicture && card.pictureUrl && (
            <Avatar
              variant="rounded"
              src={card.pictureUrl}
              alt=""
              sx={{ width: 48, height: 48 }}
            />
          )}
          <Typography fontWeight={600} sx={{ ...WRAP, flex: 1, minWidth: 0 }}>
            {name}
          </Typography>
          {!waiting && (
            <Chip
              size="small"
              color={STATUS_COLORS[card.status] ?? 'default'}
              label={text.status(card.status)}
            />
          )}
        </Box>

        {card.isDeletion && (
          <Typography color="error" fontWeight={600} variant="body2">
            {t('approvalDeletionTitle')}
          </Typography>
        )}
        {card.lines.length > 0 && (
          <ApprovalLines
            lines={card.lines}
            isCreation={card.field === 'create'}
            isDeletion={card.isDeletion}
            isPictures={!!card.pictures}
          />
        )}
        {card.pictures && <ApprovalPictures pictures={card.pictures} />}

        {card.warnings.map((warning) => (
          <Alert key={warning} severity="warning" sx={{ py: 0, ...WRAP }}>
            {text.word(warning)}
          </Alert>
        ))}
        {waiting && waitsForParent && (
          <Alert severity="info" sx={{ py: 0 }}>
            {t('approvalWaitsFor')}
          </Alert>
        )}
        {card.waitingChildren > 0 && card.actions.reject && onReject && (
          <Typography variant="body2" color="text.secondary">
            {t('approvalRejectsAlso', { count: card.waitingChildren })}
          </Typography>
        )}
        {reason && (
          <Typography variant="body2" sx={WRAP}>
            {t('approvalReasonLabel', { reason })}
          </Typography>
        )}
        {failure && (
          <Alert severity="error" sx={{ py: 0, ...WRAP }}>
            {/* A half done one says what happened by itself. */}
            {card.status === 'FAILED'
              ? failure
              : t('approvalFailureLabel', { reason: failure })}
          </Alert>
        )}

        <Box sx={{ color: 'text.secondary', ...WRAP }}>
          <Box
            sx={{
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              columnGap: 1,
            }}
          >
            <Typography variant="caption">
              {t('approvalSuggestedBy', { name: card.author.name })} ·{' '}
              {date(card.createdAt)}
            </Typography>
            {authorMarker && <Chip size="small" label={t(authorMarker)} />}
          </Box>
          {waiting && (
            <Typography variant="caption" display="block">
              {t('approvalExpiresOn', { date: date(card.expiresAt, false) })}
            </Typography>
          )}
          {card.decidedAt && (
            <Typography variant="caption" display="block">
              {card.deciderName &&
                `${t('approvalDecidedBy', { name: card.deciderName })} · `}
              {date(card.decidedAt)}
            </Typography>
          )}
        </Box>

        {buttons.length > 0 && (
          <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1 }}>
            {buttons.map(({ key, handler, color, variant }) => (
              <Button
                key={key}
                color={color}
                variant={variant}
                disabled={busy}
                onClick={() => handler!(card)}
                sx={{
                  minHeight: 44,
                  flex: { xs: '1 1 40%', sm: '0 0 auto' },
                  ...(key === 'approvalActionApprove' && {
                    ml: { sm: 'auto' },
                  }),
                }}
              >
                {t(key)}
              </Button>
            ))}
          </Box>
        )}
      </Stack>
    </Paper>
  );
}
