import { canViewAdminPanel, isStaffGrade } from '@/lib/roles';
import type { ApprovalCounts } from '@/lib/suggestions/apiTypes';
import { APPROVALS_WAITING_EVENT } from '@/pages/components/admin/AdminBadgesContext';
import { countUnansweredChats } from '@/pages/lib/adminBadges';
import { useChatContext } from '@/pages/lib/ChatContext';
import { useFetchWithCreds } from '@/pages/lib/fetch';
import { useStalePrices } from '@/pages/lib/StalePricesContext';
import { useUserContext } from '@/pages/lib/UserContext';
import { useCallback, useEffect, useRef, useState } from 'react';

/** How often the server numbers are re-read while the tab is visible. */
const POLL_MS = 60_000;

export type AdminBadges = {
  orders: number;
  approvals: number;
  chat: number;
  prices: number;
};

/**
 * Side-menu counters for the admin panel, from data the app already has: unanswered chats
 * come from the shared ChatContext (kept live by the WebSocket), stale prices
 * from StalePricesContext, and new orders from one cheap count request
 * (limit=1, only `pagination.total` is read) re-read once a minute. Waiting
 * approvals are read the same way, and taken from the approvals page when it
 * reports a newer number.
 *
 * A HELPER gets the orders and prices numbers. Approvals are not theirs to
 * decide, so they are not even requested. Chat stays 0 too: the chat API treats
 * a HELPER as a customer, so the list would be their own chats.
 */
export default function useAdminBadges(): AdminBadges {
  const { user, accessToken } = useUserContext();
  const fetchWithCreds = useFetchWithCreds();
  const { sessions, loadSessions } = useChatContext();
  const { staleCount } = useStalePrices();
  const [orders, setOrders] = useState(0);
  const [approvals, setApprovals] = useState(0);
  // A reported number must not be overwritten by an older answer still coming.
  const approvalsVersion = useRef(0);
  const isStaff = isStaffGrade(user?.grade);
  const canView = canViewAdminPanel(user?.grade);
  const hasToken = Boolean(accessToken);
  const tokenRef = useRef(accessToken);
  tokenRef.current = accessToken;

  const loadOrders = useCallback(async () => {
    const token = tokenRef.current;
    if (token == null) return;
    try {
      const { success, data } = await fetchWithCreds<{
        pagination?: { total?: number };
      }>({
        accessToken: token,
        path: '/api/order/admin?status=PENDING&limit=1',
        method: 'GET',
      });
      if (success) setOrders(data?.pagination?.total ?? 0);
    } catch (error) {
      // Best-effort: a failed read keeps the previous number.
      console.error(error);
    }
  }, [fetchWithCreds]);

  useEffect(() => {
    if (!canView || !hasToken) {
      setOrders(0);
      return undefined;
    }
    loadOrders();
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') loadOrders();
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [canView, hasToken, loadOrders]);

  const loadApprovals = useCallback(async () => {
    const token = tokenRef.current;
    if (token == null) return;
    approvalsVersion.current += 1;
    const mine = approvalsVersion.current;
    try {
      const { success, data } = await fetchWithCreds<ApprovalCounts>({
        accessToken: token,
        path: '/api/approvals/counts',
        method: 'GET',
      });
      if (mine !== approvalsVersion.current) return;
      if (success && data) setApprovals(data.waiting);
    } catch (error) {
      // Best-effort, like the orders number.
      console.error(error);
    }
  }, [fetchWithCreds]);

  useEffect(() => {
    if (!isStaff || !hasToken) {
      setApprovals(0);
      return undefined;
    }
    const onReported = (event: Event) => {
      approvalsVersion.current += 1;
      setApprovals((event as CustomEvent<number>).detail);
    };
    window.addEventListener(APPROVALS_WAITING_EVENT, onReported);
    loadApprovals();
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') loadApprovals();
    }, POLL_MS);
    return () => {
      window.removeEventListener(APPROVALS_WAITING_EVENT, onReported);
      clearInterval(timer);
    };
  }, [isStaff, hasToken, loadApprovals]);

  // The chat list is otherwise only loaded when the old widget opens.
  useEffect(() => {
    if (isStaff && hasToken) loadSessions();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isStaff, hasToken]);

  return {
    orders,
    approvals: isStaff ? approvals : 0,
    chat: isStaff ? countUnansweredChats(sessions) : 0,
    prices: canView ? staleCount : 0,
  };
}
