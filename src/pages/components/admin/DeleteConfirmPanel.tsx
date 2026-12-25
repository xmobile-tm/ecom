import { ConfirmPanel } from '@/pages/components/admin/approvals/DecisionPanels';
import { isHelperRefusal } from '@/pages/lib/helperRefusal';
import { serverMessageKey } from '@/pages/lib/serverMessageKey';
import { ResponseApi } from '@/pages/lib/types';
import { Typography } from '@mui/material';
import { useTranslations } from 'next-intl';

export type DeleteOutcome = {
  /** Null when the admin layout already says what happened. */
  message: string | null;
  severity: 'success' | 'error';
  /** The thing is no longer there to show. */
  gone: boolean;
};

/** What to tell after a `DELETE` of a product or category. */
export function deleteOutcome(
  response: ResponseApi,
  successKey: string,
  errorKey: string,
): DeleteOutcome {
  if (response.success) {
    return {
      // A Helper's own waiting new thing is withdrawn rather than deleted.
      message: response.data?.replaced
        ? 'waitingSuggestionWithdrawn'
        : successKey,
      severity: 'success',
      gone: true,
    };
  }
  // Sent for approval, held or blocked: nothing disappears.
  if (isHelperRefusal(response)) {
    return { message: null, severity: 'error', gone: false };
  }
  return {
    message: serverMessageKey(response.message) ?? errorKey,
    severity: 'error',
    gone: false,
  };
}

type Props = {
  open: boolean;
  title: string;
  question: string;
  isHelper: boolean;
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
};

/** "Delete this?" from the bottom of the screen. */
export default function DeleteConfirmPanel({
  question,
  isHelper,
  ...panel
}: Props) {
  const t = useTranslations();
  return (
    <ConfirmPanel {...panel} confirmLabel={t('delete')} confirmColor="error">
      <Typography>{question}</Typography>
      {isHelper && (
        <Typography variant="body2" color="text.secondary">
          {t('deleteNeedsApproval')}
        </Typography>
      )}
    </ConfirmPanel>
  );
}
