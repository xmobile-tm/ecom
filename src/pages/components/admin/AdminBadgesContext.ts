import type { ApprovalCounts } from '@/lib/suggestions/apiTypes';
import type { AdminBadges } from '@/pages/lib/hooks/useAdminBadges';
import { createContext, useContext, useEffect } from 'react';

/** Window event whose `detail` is the number of suggestions now waiting. */
export const APPROVALS_WAITING_EVENT = 'xm:approvals-waiting';

/**
 * Hands freshly read counts to the menu counter, so it follows the decisions
 * made on a page without asking the server again. Every answer is passed on,
 * even an unchanged one: the menu may have read another number in between.
 */
export function useReportApprovalsWaiting(counts: ApprovalCounts | undefined) {
  useEffect(() => {
    if (counts === undefined) return;
    window.dispatchEvent(
      new CustomEvent(APPROVALS_WAITING_EVENT, { detail: counts.waiting }),
    );
  }, [counts]);
}

/** Filled by AdminLayout: anything inside a page can read without a request. */
export const AdminBadgesContext = createContext<AdminBadges>({
  orders: 0,
  approvals: 0,
  chat: 0,
  prices: 0,
});

/** The side-menu counters. Only for components rendered inside AdminLayout. */
export function useAdminBadgeCounts(): AdminBadges {
  return useContext(AdminBadgesContext);
}
