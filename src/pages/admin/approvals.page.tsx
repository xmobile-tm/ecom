import {
  APPROVAL_KINDS,
  type ApprovalCard,
  type ApprovalKind,
  type ApprovalTab,
} from '@/lib/suggestions/apiTypes';
import { canViewAdminPanel, isHelperGrade } from '@/lib/roles';
import { useReportApprovalsWaiting } from '@/pages/components/admin/AdminBadgesContext';
import AdminLayout from '@/pages/components/admin/AdminLayout';
import { adminServerSideProps } from '@/pages/components/admin/adminServerSideProps';
import CardSummary from '@/pages/components/admin/approvals/CardSummary';
import { isSelectable } from '@/pages/components/admin/approvals/ApprovalCard';
import ApprovalFilters from '@/pages/components/admin/approvals/ApprovalFilters';
import ApprovalGroup, {
  groupCards,
} from '@/pages/components/admin/approvals/ApprovalGroup';
import CorrectPanel, {
  useCorrect,
} from '@/pages/components/admin/approvals/CorrectPanel';
import {
  ConfirmPanel,
  RejectPanel,
} from '@/pages/components/admin/approvals/DecisionPanels';
import NoticeSnackbar from '@/pages/components/admin/approvals/NoticeSnackbar';
import SelectionBar from '@/pages/components/admin/approvals/SelectionBar';
import { useApprovalText } from '@/pages/components/admin/approvals/text';
import useApprovalDecisions, {
  MAX_SELECTED,
} from '@/pages/components/admin/approvals/useApprovalDecisions';
import useApprovalList, {
  ApprovalQuery,
} from '@/pages/components/admin/approvals/useApprovalList';
import useEditNewProduct from '@/pages/components/admin/approvals/useEditNewProduct';
import useWithdraw from '@/pages/components/admin/approvals/useWithdraw';
import WithdrawPanel from '@/pages/components/admin/approvals/WithdrawPanel';
import AddEditProductDialog from '@/pages/components/AddEditProductDialog';
import { useUserContext } from '@/pages/lib/UserContext';
import CheckCircleOutlineIcon from '@mui/icons-material/CheckCircleOutline';
import {
  Alert,
  Box,
  Button,
  CircularProgress,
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

/** A Helper's page holds their own changes only, and says so. */
const OWN_EMPTY_KEYS: Record<ApprovalTab, string> = {
  waiting: 'approvalEmptyMineWaiting',
  outdated: 'approvalEmptyMineOutdated',
  history: 'approvalEmptyHistory',
};

const SECTION_KEYS: Record<ApprovalKind, string> = {
  category: 'approvalSectionCategory',
  brand: 'approvalSectionBrand',
  price: 'approvalSectionPrice',
  product: 'approvalSectionProduct',
};

/** A colour of its own per section, to see where one ends while skimming. */
const SECTION_COLORS: Record<ApprovalKind, { main: string; tint: string }> = {
  category: { main: '#1e4e8c', tint: '#e6eefa' },
  brand: { main: '#6b3fa0', tint: '#f1eafa' },
  price: { main: '#1f6f43', tint: '#e5f3ea' },
  product: { main: '#9a4d00', tint: '#fbeee0' },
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
  useReportApprovalsWaiting(list.counts);
  const isHelper = isHelperGrade(user?.grade);
  const withdraw = useWithdraw(token, async ({ card, ok, current }) => {
    list.updateCard(card.id, (old) => current ?? old);
    list.refreshCounts();
    // What depended on it is closed by the server when the list is read.
    if (!current || (ok && card.waitingChildren > 0)) await list.reload();
  });

  // The corrected change is a new card.
  const correct = useCorrect(token, list.reload);
  // A new product has too much to it for the few boxes of the panel.
  const editProduct = useEditNewProduct(token, list.reload);
  const askCorrect = (card: ApprovalCard) =>
    card.action === 'product.create'
      ? editProduct.ask(card)
      : correct.ask(card);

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

  const renderGroups = (cards: ApprovalCard[]) =>
    groupCards(cards).map((group) => (
      <ApprovalGroup
        key={group[0].group.key}
        cards={group}
        waitingIds={waitingIds}
        busy={busy || withdraw.busy || correct.busy || editProduct.busy}
        {...(isHelper
          ? { onWithdraw: withdraw.ask, onCorrect: askCorrect }
          : {
              onApprove: decisions.approve,
              onReject: decisions.reject,
              onDismiss: decisions.dismiss,
            })}
        {...(selectable && {
          onSelectChange: decisions.toggle,
          isSelected: (card: ApprovalCard) => ticked.has(card.id),
        })}
      />
    ));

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
                  : (isHelper ? OWN_EMPTY_KEYS : EMPTY_KEYS)[query.tab],
              )}
            </Typography>
          </Stack>
        )}
        {query.tab === 'history' && renderGroups(list.cards)}
        {(query.tab === 'history' ? [] : APPROVAL_KINDS).map((kind) => {
          const ofKind = list.cards.filter((card) => card.kind === kind);
          if (ofKind.length === 0) return null;
          const { main, tint } = SECTION_COLORS[kind];
          return (
            <Box
              key={kind}
              sx={{
                border: 2,
                borderColor: main,
                borderRadius: 2,
                bgcolor: tint,
                // Room between two sections, more than between their cards.
                mb: 3,
              }}
            >
              <Typography
                component="h2"
                variant="h5"
                sx={{
                  bgcolor: main,
                  color: '#fff',
                  fontWeight: 700,
                  px: 2,
                  py: 1.5,
                }}
              >
                {t(SECTION_KEYS[kind])}
              </Typography>
              <Stack spacing={2} sx={{ p: { xs: 1, sm: 2 } }}>
                {renderGroups(ofKind)}
              </Stack>
            </Box>
          );
        })}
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
    <AdminLayout titleKey={isHelper ? 'mySuggestionsTitle' : 'approvalsTitle'}>
      <Box sx={{ width: '100%', maxWidth: 1100, mx: 'auto' }}>
        <Stack spacing={2}>
          {isHelper && (
            <Typography variant="body2" color="text.secondary">
              {t('mySuggestionsIntro')}
            </Typography>
          )}
          <ApprovalFilters
            query={query}
            onChange={setQuery}
            counts={list.counts}
            // A Helper only ever sees their own.
            authors={isHelper ? undefined : list.authors}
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
            <CardSummary card={panel.card} />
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

      <WithdrawPanel withdraw={withdraw} />
      <CorrectPanel correct={correct} />
      {editProduct.args && (
        <AddEditProductDialog
          args={editProduct.args}
          handleClose={editProduct.close}
          snackbarErrorHandler={editProduct.report}
        />
      )}

      <NoticeSnackbar
        notice={
          notice ?? withdraw.notice ?? correct.notice ?? editProduct.notice
        }
        onClose={() => {
          decisions.closeNotice();
          withdraw.closeNotice();
          correct.closeNotice();
          editProduct.closeNotice();
        }}
      />
    </AdminLayout>
  );
}
