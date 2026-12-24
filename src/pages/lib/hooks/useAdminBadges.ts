import { canViewAdminPanel, isStaffGrade } from '@/lib/roles';
import { countUnansweredChats } from '@/pages/lib/adminBadges';
import { useChatContext } from '@/pages/lib/ChatContext';
import { useFetchWithCreds } from '@/pages/lib/fetch';
import { useStalePrices } from '@/pages/lib/StalePricesContext';
import { useUserContext } from '@/pages/lib/UserContext';
import { useCallback, useEffect, useRef, useState } from 'react';

/** How often the new-orders number is re-read while the tab is visible. */
const ORDERS_POLL_MS = 60_000;

export type AdminBadges = {
  orders: number;
  chat: number;
  prices: number;
};

/**
 * Side-menu counters for the admin panel, from data the app already has: unanswered chats
 * come from the shared ChatContext (kept live by the WebSocket), stale prices
 * from StalePricesContext, and new orders from one cheap count request
 * (limit=1, only `pagination.total` is read) re-read once a minute.
 *
 * A HELPER gets the orders and prices numbers. Chat stays 0 for them: the chat
 * API treats a HELPER as a customer, so the list would be their own chats.
 */
export default function useAdminBadges(): AdminBadges {
  const { user, accessToken } = useUserContext();
  const fetchWithCreds = useFetchWithCreds();
  const { sessions, loadSessions } = useChatContext();
  const { staleCount } = useStalePrices();
  const [orders, setOrders] = useState(0);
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
    }, ORDERS_POLL_MS);
    return () => clearInterval(timer);
  }, [canView, hasToken, loadOrders]);

  // The chat list is otherwise only loaded when the old widget opens.
  useEffect(() => {
    if (isStaff && hasToken) loadSessions();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isStaff, hasToken]);

  return {
    orders,
    chat: isStaff ? countUnansweredChats(sessions) : 0,
    prices: canView ? staleCount : 0,
  };
}
