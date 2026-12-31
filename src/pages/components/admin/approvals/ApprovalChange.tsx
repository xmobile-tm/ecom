import type { ApprovalCard as Card } from '@/lib/suggestions/apiTypes';
import ApprovalLines from '@/pages/components/admin/approvals/ApprovalLines';
import ApprovalPictures from '@/pages/components/admin/approvals/ApprovalPictures';
import { bundleKind } from '@/pages/components/admin/approvals/bundle';
import { canCorrect } from '@/pages/components/admin/approvals/CorrectPanel';
import { useApprovalText } from '@/pages/components/admin/approvals/text';
import {
  Alert,
  Box,
  Button,
  Checkbox,
  Chip,
  Stack,
  Typography,
} from '@mui/material';
import { useTranslations } from 'next-intl';

const WRAP = { overflowWrap: 'anywhere' } as const;

export const STATUS_COLORS: Partial<
  Record<Card['status'], 'success' | 'error' | 'warning' | 'info'>
> = {
  APPROVED: 'success',
  ALREADY_DONE: 'success',
  REJECTED: 'error',
  FAILED: 'error',
  OUTDATED: 'warning',
  APPLYING: 'info',
};

/** What the lines of a card would only say again. */
function usefulLines(card: Card, nameOf: (value: string) => string) {
  const known = [nameOf(card.itemName), nameOf(card.group.name)];
  const isAbout = (label: string) =>
    label === 'approvalFieldName' || label === 'approvalFieldProduct';
  return card.lines.filter(
    (line) =>
      // The pictures next to them say it.
      !line.label.startsWith('approvalImages') &&
      !(
        (card.field === 'create' || card.isDeletion) &&
        isAbout(line.label) &&
        !line.locale &&
        known.includes(nameOf(line.to ?? line.from ?? ''))
      ),
  );
}

export type ApprovalChangeProps = {
  card: Card;
  /** Said above it when it is about another thing than the bundle. */
  title?: string;
  /** Its status, reason and decider are said here, not once for all. */
  showStatus: boolean;
  /** "Merdan · 20 Dec", when the cards of the bundle differ in it. */
  origin?: string;
  decided?: string;
  picked?: boolean;
  /** Giving it shows a tick box. */
  onPick?: (picked: boolean) => void;
  busy?: boolean;
  onWithdraw?: (card: Card) => void;
  onCorrect?: (card: Card) => void;
};

/** One suggestion inside its bundle. Holds no state and fetches no lists. */
export default function ApprovalChange({
  card,
  title,
  showStatus,
  origin,
  decided,
  picked = false,
  onPick,
  busy = false,
  onWithdraw,
  onCorrect,
}: ApprovalChangeProps) {
  const t = useTranslations();
  const text = useApprovalText();
  const failure = text.failureReason(card.failureReason);
  const reason = text.rejectReason(card.reason);
  const lines = usefulLines(card, text.name);
  const label =
    title ??
    [...new Set(card.lines.map((line) => text.word(line.label)))].join(', ');
  const buttons = [
    {
      key: 'approvalActionWithdraw',
      shown: card.actions.withdraw,
      handler: onWithdraw,
    },
    {
      key: 'approvalActionCorrect',
      shown: canCorrect(card),
      handler: onCorrect,
    },
  ].filter(({ shown, handler }) => shown && handler);

  return (
    <Box
      data-testid="approval-change"
      sx={{
        display: 'flex',
        flexWrap: { xs: onPick ? 'nowrap' : 'wrap', sm: 'nowrap' },
        alignItems: 'flex-start',
        gap: 1,
        px: { xs: 1.5, sm: 2 },
        py: 1.25,
        borderTop: 1,
        borderColor: 'divider',
        ...(picked && { bgcolor: '#f3f8ff' }),
      }}
    >
      {onPick && (
        <Checkbox
          checked={picked}
          disabled={busy}
          onChange={(event) => onPick(event.target.checked)}
          inputProps={{ 'aria-label': `${t('approvalSelect')}: ${label}` }}
          sx={{ width: 44, height: 44, my: -0.75, ml: -1 }}
        />
      )}
      <Stack
        spacing={1}
        sx={{ flex: { xs: onPick ? 1 : '1 1 100%', sm: 1 }, minWidth: 0 }}
      >
        {(title || showStatus) && (
          <Box
            sx={{
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              gap: 1,
            }}
          >
            {title && (
              <Typography fontWeight={600} variant="body2" sx={WRAP}>
                {title}
              </Typography>
            )}
            {showStatus && card.status !== 'WAITING' && (
              <Chip
                size="small"
                color={STATUS_COLORS[card.status] ?? 'default'}
                label={text.status(card.status)}
              />
            )}
          </Box>
        )}
        {lines.length > 0 && (
          <ApprovalLines
            lines={lines}
            isCreation={card.field === 'create'}
            isDeletion={card.isDeletion}
          />
        )}
        {card.pictures && (
          <ApprovalPictures
            pictures={card.pictures}
            isNew={card.group.key.startsWith(`${bundleKind([card])}:new-`)}
          />
        )}
        {card.warnings.map((warning) => (
          <Alert key={warning} severity="warning" sx={{ py: 0, ...WRAP }}>
            {text.word(warning)}
          </Alert>
        ))}
        {showStatus && reason && (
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
        {[origin, showStatus ? decided : undefined].map(
          (said) =>
            said && (
              <Typography
                key={said}
                variant="caption"
                color="text.secondary"
                sx={WRAP}
              >
                {said}
              </Typography>
            ),
        )}
      </Stack>
      {buttons.length > 0 && (
        <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1 }}>
          {buttons.map(({ key, handler }) => (
            <Button
              key={key}
              variant="outlined"
              color={key === 'approvalActionCorrect' ? 'primary' : 'inherit'}
              disabled={busy}
              onClick={() => handler!(card)}
              sx={{ minHeight: 44 }}
            >
              {t(key)}
            </Button>
          ))}
        </Box>
      )}
    </Box>
  );
}
