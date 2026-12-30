import CardSummary from '@/pages/components/admin/approvals/CardSummary';
import { ConfirmPanel } from '@/pages/components/admin/approvals/DecisionPanels';
import { useApprovalText } from '@/pages/components/admin/approvals/text';
import type useWithdraw from '@/pages/components/admin/approvals/useWithdraw';
import { Alert, Typography } from '@mui/material';
import { useTranslations } from 'next-intl';

/** The "Withdraw this change?" bottom panel of `useWithdraw`. */
export default function WithdrawPanel({
  withdraw,
}: {
  withdraw: ReturnType<typeof useWithdraw>;
}) {
  const t = useTranslations();
  const text = useApprovalText();
  const { card, busy, cancel, confirm } = withdraw;

  return (
    <ConfirmPanel
      open={!!card}
      title={t('approvalWithdrawTitle')}
      confirmLabel={t('approvalConfirmWithdraw')}
      confirmColor="error"
      busy={busy}
      onCancel={cancel}
      onConfirm={confirm}
    >
      {card && (
        <>
          <Typography fontWeight={600}>{text.name(card.itemName)}</Typography>
          <CardSummary card={card} />
          <Typography variant="body2">{t('approvalWithdrawText')}</Typography>
          {card.waitingChildren > 0 && (
            <Alert severity="warning">
              {t('approvalWithdrawChildren', { count: card.waitingChildren })}
            </Alert>
          )}
        </>
      )}
    </ConfirmPanel>
  );
}
