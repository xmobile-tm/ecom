import type { ApprovalCard, ApprovalTab } from '@/lib/suggestions/apiTypes';
import { canViewAdminPanel, isHelperGrade } from '@/lib/roles';
import { useReportApprovalsWaiting } from '@/pages/components/admin/AdminBadgesContext';
import AdminLayout from '@/pages/components/admin/AdminLayout';
import { adminServerSideProps } from '@/pages/components/admin/adminServerSideProps';
import { isSelectable } from '@/pages/components/admin/approvals/ApprovalCard';
import ApprovalFilters from '@/pages/components/admin/approvals/ApprovalFilters';
import ApprovalGroup, {
  groupCards,
} from '@/pages/components/admin/approvals/ApprovalGroup';
import {
  ConfirmPanel,
  RejectPanel,
} from '@/pages/components/admin/approvals/DecisionPanels';
import SelectionBar from '@/pages/components/admin/approvals/SelectionBar';
import { useApprovalText } from '@/pages/components/admin/approvals/text';
import useApprovalDecisions, {
  MAX_SELECTED,
} from '@/pages/components/admin/approvals/useApprovalDecisions';
import useApprovalList, {
  ApprovalQuery,
} from '@/pages/components/admin/approvals/useApprovalList';
import { useUserContext } from '@/pages/lib/UserContext';
import CheckCircleOutlineIcon from '@mui/icons-material/CheckCircleOutline';
import {
  Alert,
  Box,
  Button,
  CircularProgress,
  Snackbar,
  Stack,
  Typography,
} from '@mui/material';
import { useTranslations } from 'next-intl';
import { useState } from 'react';

export const getServerSideProps = adminServerSideProps();

const EMPTY_KEYS: Record<ApprovalTab, string> = {
  waiting: 'approvalEmptyWaiting',
  outdated: 'approvalEmptyOutdated',
  history: 'approvalEmptyHistory',
};

const TOUCH = { minHeight: 44 } as const;

export default function ApprovalsPage() {
  const t = useTranslations();
  const text = useApprovalText();
  const { user, accessToken } = useUserContext();
  const [query, setQuery] = useState<ApprovalQuery>({
    tab: 'waiting',
    kind: '',
    author: '',
  });
  const token = canViewAdminPanel(user?.grade) ? accessToken : null;
  const list = useApprovalList(query, token);
  const decisions = useApprovalDecisions(
    list,
    token,
    `${query.tab}|${query.kind}|${query.author}`,
  );
  const { panel, notice, busy, selected } = decisions;
  useReportApprovalsWaiting(list.counts?.waiting);

  const waitingIds = new Set(
    list.cards
      .filter((card) => card.status === 'WAITING')
      .map((card) => card.id),
  );
  const selectable = list.cards.some(isSelectable);
  const ticked = new Set(selected);

  const retry = (onClick: () => void) => (
    <Alert
      severity="error"
      action={
        <Button color="inherit" onClick={onClick} sx={TOUCH}>
          {t('approvalRetry')}
        </Button>
      }
    >
      {t('approvalLoadError')}
    </Alert>
  );

  const describe = (card: ApprovalCard) => (
    <Box component="ul" sx={{ m: 0, pl: 2.5 }}>
      {card.lines.map((line) => (
        <li key={`${line.label}-${line.locale}-${line.from}-${line.to}`}>
          {`${text.word(line.label)}: ${text.value(line.from)} → ${text.value(
            line.to,
          )}`}
        </li>
      ))}
    </Box>
  );

  let content;
  if (list.status === 'loading') {
    content = (
      <Box sx={{ display: 'flex', justifyContent: 'center', py: 6 }}>
        <CircularProgress />
      </Box>
    );
  } else if (list.status === 'error') {
    content = retry(list.reload);
  } else {
    content = (
      <>
        {list.cards.length === 0 && !list.nextCursor && (
          <Stack alignItems="center" spacing={1} sx={{ py: 6 }}>
            <CheckCircleOutlineIcon color="disabled" sx={{ fontSize: 48 }} />
            <Typography color="text.secondary" textAlign="center">
              {t(
                query.kind || query.author
                  ? 'approvalEmptyFiltered'
                  : EMPTY_KEYS[query.tab],
              )}
            </Typography>
          </Stack>
        )}
        {groupCards(list.cards).map((cards) => (
          <ApprovalGroup
            key={cards[0].group.key}
            cards={cards}
            waitingIds={waitingIds}
            busy={busy}
            onApprove={decisions.approve}
            onReject={decisions.reject}
            onDismiss={decisions.dismiss}
            {...(selectable && {
              onSelectChange: decisions.toggle,
              isSelected: (card: ApprovalCard) => ticked.has(card.id),
            })}
          />
        ))}
        {list.more === 'error' && retry(list.loadMore)}
        {list.nextCursor && list.more !== 'error' && (
          <Button
            variant="outlined"
            fullWidth
            disabled={list.more === 'loading'}
            onClick={list.loadMore}
            startIcon={
              list.more === 'loading' && <CircularProgress size={18} />
            }
            sx={TOUCH}
          >
            {t('approvalLoadMore')}
          </Button>
        )}
      </>
    );
  }

  return (
    <AdminLayout titleKey="approvalsTitle">
      <Box sx={{ width: '100%', maxWidth: 720, mx: 'auto' }}>
        <Stack spacing={2}>
          <ApprovalFilters
            query={query}
            onChange={setQuery}
            counts={list.counts}
            // A Helper only ever sees their own.
            authors={isHelperGrade(user?.grade) ? undefined : list.authors}
          />
          {content}
          <SelectionBar
            count={selected.length}
            max={MAX_SELECTED}
            busy={busy}
            onApprove={decisions.approveSelected}
            onReject={decisions.rejectSelected}
            onClear={decisions.clear}
          />
        </Stack>
      </Box>

      <RejectPanel
        open={panel?.type === 'reject'}
        count={panel?.type === 'reject' ? panel.ids.length : 1}
        busy={busy}
        onCancel={decisions.cancel}
        onSubmit={decisions.submitReject}
      />
      <ConfirmPanel
        open={panel?.type === 'approve'}
        title={t('approvalConfirmTitle')}
        confirmLabel={t('approvalConfirmApprove')}
        confirmColor="success"
        busy={busy}
        onCancel={decisions.cancel}
        onConfirm={decisions.confirmApprove}
      >
        {panel?.type === 'approve' && (
          <>
            <Typography fontWeight={600}>
              {text.name(panel.card.itemName)}
            </Typography>
            {describe(panel.card)}
            {panel.card.warnings.map((warning) => (
              <Alert key={warning} severity="warning">
                {text.word(warning)}
              </Alert>
            ))}
          </>
        )}
      </ConfirmPanel>
      <ConfirmPanel
        open={panel?.type === 'children'}
        title={t('approvalConfirmTitle')}
        confirmLabel={t('approvalConfirmWithChildren')}
        confirmColor="error"
        busy={busy}
        onCancel={decisions.cancel}
        onConfirm={decisions.confirmChildren}
      >
        {panel?.type === 'children' && (
          <>
            <Typography>{t('approvalChildrenText')}</Typography>
            <Box component="ul" sx={{ m: 0, pl: 2.5 }}>
              {panel.dependents.map((card) => (
                <li key={card.id}>
                  {`${text.name(card.itemName)}: ${card.lines
                    .map((line) => text.word(line.label))
                    .join(', ')}`}
                </li>
              ))}
            </Box>
          </>
        )}
      </ConfirmPanel>

      {/* At the top: the selection bar and the buttons are at the bottom. */}
      <Snackbar
        open={!!notice}
        // A problem stays until it is closed.
        autoHideDuration={notice?.severity === 'success' ? 4000 : null}
        onClose={(_, reason) => {
          if (reason !== 'clickaway') decisions.closeNotice();
        }}
        anchorOrigin={{ vertical: 'top', horizontal: 'center' }}
      >
        {notice ? (
          <Alert
            severity={notice.severity}
            onClose={decisions.closeNotice}
            sx={{
              width: '100%',
              maxHeight: '50dvh',
              overflowY: 'auto',
              overflowWrap: 'anywhere',
              boxShadow: 3,
            }}
          >
            {notice.message}
            {notice.lines?.map((line, index) => (
              // eslint-disable-next-line react/no-array-index-key -- plain text, two may be alike
              <Typography key={index} variant="body2" sx={{ mt: 0.5 }}>
                {line}
              </Typography>
            ))}
          </Alert>
        ) : undefined}
      </Snackbar>
    </AdminLayout>
  );
}
