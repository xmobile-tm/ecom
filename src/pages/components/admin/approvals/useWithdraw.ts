import type {
  ApprovalAnswerData,
  ApprovalCard,
  ApprovalCode,
} from '@/lib/suggestions/apiTypes';
import type { ApprovalNotice } from '@/pages/components/admin/approvals/useApprovalDecisions';
import { useFetchWithCreds } from '@/pages/lib/fetch';
import type { ResponseApi } from '@/pages/lib/types';
import { useTranslations } from 'next-intl';
import { useRef, useState } from 'react';

export type WithdrawResult = {
  /** The card the author asked to withdraw. */
  card: ApprovalCard;
  ok: boolean;
  /** As the server has it now; absent when it sent none. */
  current?: ApprovalCard;
};

const CODE_WORDS: Partial<Record<ApprovalCode, string>> = {
  NOT_WAITING: 'approvalWithdrawTooLate',
  BEING_APPLIED: 'approvalStatusApplying',
  EXPIRED: 'approvalStatusExpired',
};

/**
 * Takes back one's own waiting suggestion, after a confirmation: `ask(card)`,
 * then `<WithdrawPanel>` with what this returns. `onDone` is called after every
 * answer, a refusal too, so that the screen can show the card as it is now.
 */
export default function useWithdraw(
  accessToken: string | null | undefined,
  onDone: (result: WithdrawResult) => void | Promise<void>,
) {
  const t = useTranslations();
  const fetchWithCreds = useFetchWithCreds();
  const [card, setCard] = useState<ApprovalCard | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<ApprovalNotice | null>(null);
  const running = useRef(false);

  const ask = (next: ApprovalCard) => {
    if (running.current) return;
    setNotice(null);
    setCard(next);
  };

  const cancel = () => {
    if (!running.current) setCard(null);
  };

  const confirm = async () => {
    if (!card || !accessToken || running.current) return;
    running.current = true;
    setBusy(true);
    try {
      const res = (await fetchWithCreds<ApprovalAnswerData>({
        accessToken,
        path: '/api/approvals/own',
        method: 'POST',
        body: { id: card.id, action: 'withdraw' },
      })) as ResponseApi<ApprovalAnswerData> & { code?: ApprovalCode };
      setNotice(
        res.success
          ? { severity: 'success', message: t('approvalDoneWithdrawn') }
          : {
              severity: 'warning',
              message: t(
                (res.code && CODE_WORDS[res.code]) ?? 'approvalActionError',
              ),
            },
      );
      setCard(null);
      await onDone({ card, ok: res.success, current: res.data?.card });
    } catch {
      setCard(null);
      setNotice({ severity: 'error', message: t('approvalActionError') });
    } finally {
      running.current = false;
      setBusy(false);
    }
  };

  return {
    /** The card being asked about, if any. */
    card,
    busy,
    notice,
    closeNotice: () => setNotice(null),
    ask,
    cancel,
    confirm,
  };
}
