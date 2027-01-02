import { isHelperGrade } from '@/lib/roles';
import type { ApprovalCard } from '@/lib/suggestions/apiTypes';
import CardSummary from '@/pages/components/admin/approvals/CardSummary';
import NoticeSnackbar from '@/pages/components/admin/approvals/NoticeSnackbar';
import { useApprovalText } from '@/pages/components/admin/approvals/text';
import useWaitingSuggestions, {
  WaitingSuggestions,
  WaitingSuggestionsQuery,
} from '@/pages/components/admin/approvals/useWaitingSuggestions';
import useWithdraw from '@/pages/components/admin/approvals/useWithdraw';
import WithdrawPanel from '@/pages/components/admin/approvals/WithdrawPanel';
import { useUserContext } from '@/pages/lib/UserContext';
import {
  Alert,
  Box,
  Button,
  Link,
  Stack,
  type SxProps,
  type Theme,
  Typography,
} from '@mui/material';
import NextLink from 'next/link';
import { useTranslations } from 'next-intl';
import { useState } from 'react';

const APPROVALS_PATH = '/admin/approvals';
/** More than this would push the form off a phone's screen. */
const SHOWN_AT_FIRST = 3;
const TOUCH = { minHeight: 44, minWidth: 44 } as const;
const LINK_SX = {
  ...TOUCH,
  display: 'inline-flex',
  alignItems: 'center',
  fontWeight: 600,
} as const;

export type WaitingSuggestionsViewProps = {
  /** From `useWaitingSuggestions`, which several views may share. */
  data: WaitingSuggestions;
  /** For a part of the screen: which of the cards belong to it. */
  filter?: (card: ApprovalCard) => boolean;
  /** After a Helper withdrew one, so that the screen can load again. */
  onWithdrawn?: (card: ApprovalCard) => void;
  sx?: SxProps<Theme>;
};

/**
 * The yellow note of an edit screen. An Admin is told how many changes wait; a
 * Helper sees theirs and can withdraw them. Takes no room when there are none.
 */
export function WaitingSuggestionsView({
  data,
  filter,
  onWithdrawn,
  sx,
}: WaitingSuggestionsViewProps) {
  const t = useTranslations();
  const text = useApprovalText();
  const { user, accessToken } = useUserContext();
  const isHelper = isHelperGrade(user?.grade);
  const [showAll, setShowAll] = useState(false);
  const withdraw = useWithdraw(accessToken, async ({ card, ok }) => {
    if (ok) {
      data.removeCard(card.id);
      onWithdrawn?.(card);
    }
    // A refusal means it changed meanwhile; what depended on it is gone too.
    await data.reload();
  });

  const cards = filter ? data.cards.filter(filter) : data.cards;
  const count = filter ? cards.length : data.total;

  let note = null;
  if (count > 0 && !isHelper) {
    note = (
      <Alert severity="warning" sx={sx}>
        {t('waitingSuggestionsNote', { count })}{' '}
        <Link component={NextLink} href={APPROVALS_PATH} sx={LINK_SX}>
          {t('waitingSuggestionsView')}
        </Link>
      </Alert>
    );
  } else if (count > 0) {
    const shown = showAll ? cards : cards.slice(0, SHOWN_AT_FIRST);
    note = (
      <Alert
        severity="warning"
        sx={[
          { '& .MuiAlert-message': { flex: 1, minWidth: 0 } },
          ...(Array.isArray(sx) ? sx : [sx]),
        ]}
      >
        <Typography variant="body2" fontWeight={600}>
          {t('waitingSuggestionsMine', { count })}
        </Typography>
        <Stack sx={{ overflowWrap: 'anywhere' }}>
          {shown.map((card) => (
            <Box
              key={card.id}
              sx={{ borderTop: 1, borderColor: 'divider', mt: 1, pt: 1 }}
            >
              <Typography variant="body2" fontWeight={600}>
                {text.name(card.itemName)}
              </Typography>
              {/* A long description scrolls instead of filling the screen. */}
              <Box sx={{ maxHeight: 160, overflowY: 'auto' }}>
                <CardSummary card={card} />
              </Box>
              {card.status === 'APPLYING' && (
                <Typography variant="body2">
                  {text.status(card.status)}
                </Typography>
              )}
              {card.failureReason && (
                <Typography variant="body2" color="error">
                  {t('approvalFailureLabel', {
                    reason: text.failureReason(card.failureReason)!,
                  })}
                </Typography>
              )}
              {card.actions.withdraw && (
                <Button
                  color="inherit"
                  variant="outlined"
                  size="small"
                  disabled={withdraw.busy}
                  onClick={() => withdraw.ask(card)}
                  aria-label={`${t('approvalActionWithdraw')}: ${text.name(
                    card.itemName,
                  )}`}
                  sx={{ ...TOUCH, mt: 0.5 }}
                >
                  {t('approvalActionWithdraw')}
                </Button>
              )}
            </Box>
          ))}
        </Stack>
        {shown.length < cards.length && (
          <Button color="inherit" onClick={() => setShowAll(true)} sx={TOUCH}>
            {t('approvalLoadMore')}
          </Button>
        )}
        {count > cards.length && (
          <Link component={NextLink} href={APPROVALS_PATH} sx={LINK_SX}>
            {t('waitingSuggestionsAll')}
          </Link>
        )}
      </Alert>
    );
  }

  return (
    <>
      {note}
      {/* Outside the note: they outlive the last card. */}
      {isHelper && (
        <>
          <WithdrawPanel withdraw={withdraw} />
          <NoticeSnackbar
            notice={withdraw.notice}
            onClose={withdraw.closeNotice}
          />
        </>
      )}
    </>
  );
}

export type WaitingSuggestionsNoteProps = WaitingSuggestionsQuery &
  Omit<WaitingSuggestionsViewProps, 'data' | 'filter'>;

/** The note with its own request, for a screen with one place for it. */
export default function WaitingSuggestionsNote({
  itemType,
  ids,
  refreshKey,
  ...view
}: WaitingSuggestionsNoteProps) {
  const data = useWaitingSuggestions({ itemType, ids, refreshKey });
  return <WaitingSuggestionsView data={data} {...view} />;
}
