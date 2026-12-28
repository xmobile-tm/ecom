import { isStaffGrade } from '@/lib/roles';
import { countUnansweredChats } from '@/pages/lib/adminBadges';
import { useChatContext } from '@/pages/lib/ChatContext';
import { useFetchWithCreds } from '@/pages/lib/fetch';
import { useStalePrices } from '@/pages/lib/StalePricesContext';
import { useUserContext } from '@/pages/lib/UserContext';
import { useRouter } from 'next/router';
import {
  ReactNode,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

/** Inside the admin panel: how often new orders are re-read while visible. */
const ORDERS_POLL_MS = 60_000;
/** In the shop: a page change re-reads new orders once they are this old. */
const ORDERS_MAX_AGE_MS = 5 * 60_000;

export type AdminBadges = {
  orders: number;
  chat: number;
  prices: number;
};

const AdminBadgesContext = createContext<AdminBadges>({
  orders: 0,
  chat: 0,
  prices: 0,
});

/** Staff counters; all 0 for everyone else. */
export const useAdminBadges = () => useContext(AdminBadgesContext);

/** True while anything counted in the admin panel is waiting for staff. */
export const useAdminNeedsAttention = () => {
  const { orders, chat, prices } = useAdminBadges();
  return orders + chat + prices > 0;
};

/**
 * Counters behind the admin side menu and the red dot on the Admin panel
 * buttons, from data the app already has: unanswered chats come from the shared
 * ChatContext (kept live by the WebSocket), stale prices from
 * StalePricesContext, and new orders from one cheap count request (limit=1,
 * only `pagination.total` is read). That one is re-read once a minute inside the
 * panel; in the shop there is no timer, only a page change after five minutes.
 *
 * It lives above the pages because the shop header remounts on every
 * navigation, which would otherwise cost a request each time. Customers never
 * trigger a request.
 */
export default function AdminBadgesContextProvider({
  children,
}: {
  children: ReactNode;
}) {
  const { user, accessToken } = useUserContext();
  const fetchWithCreds = useFetchWithCreds();
  const { sessions, loadSessions } = useChatContext();
  const { staleCount } = useStalePrices();
  const router = useRouter();
  const { pathname } = router;
  const [orders, setOrders] = useState(0);
  const isStaff = isStaffGrade(user?.grade);
  const hasToken = Boolean(accessToken);
  const tokenRef = useRef(accessToken);
  tokenRef.current = accessToken;
  // Moving between admin pages, or in and out of the panel, re-reads the
  // numbers; moving around the shop does not.
  const inPanel = /^\/admin(\/|$)/.test(pathname);
  const section = inPanel ? pathname : 'shop';
  const ordersReadAtRef = useRef(0);

  const loadOrders = useCallback(async () => {
    const token = tokenRef.current;
    if (token == null) return;
    ordersReadAtRef.current = Date.now();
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
    if (!isStaff || !hasToken) {
      setOrders(0);
      return undefined;
    }
    loadOrders();
    if (!inPanel) {
      const onRouteChange = () => {
        if (Date.now() - ordersReadAtRef.current > ORDERS_MAX_AGE_MS)
          loadOrders();
      };
      router.events?.on('routeChangeComplete', onRouteChange);
      return () => router.events?.off('routeChangeComplete', onRouteChange);
    }
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') loadOrders();
    }, ORDERS_POLL_MS);
    return () => clearInterval(timer);
  }, [isStaff, hasToken, inPanel, section, router.events, loadOrders]);

  // The chat list is otherwise only loaded when the old widget opens.
  useEffect(() => {
    if (isStaff && hasToken) loadSessions();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isStaff, hasToken, section]);

  const chat = isStaff ? countUnansweredChats(sessions) : 0;
  const prices = isStaff ? staleCount : 0;
  const value = useMemo(
    () => ({ orders: isStaff ? orders : 0, chat, prices }),
    [isStaff, orders, chat, prices],
  );

  return (
    <AdminBadgesContext.Provider value={value}>
      {children}
    </AdminBadgesContext.Provider>
  );
}
