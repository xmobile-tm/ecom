import BASE_URL from '@/lib/ApiEndpoints';
import ChatMentionActions from '@/pages/components/chat/ChatMentionActions';
import ChatOrderCard from '@/pages/components/chat/ChatOrderCard';
import type { ChatOrderRef, ResponseApi } from '@/pages/lib/types';
import { useUserContext } from '@/pages/lib/UserContext';
import { chatMeta, navy } from '@/styles/theme';
import { Box, Button, CircularProgress, Typography } from '@mui/material';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useRef, useState } from 'react';

export interface ChatOrdersListProps {
  sessionId: string;
  title: string;
  orderHref: (order: ChatOrderRef) => string;
  onAttachOrder?: (order: ChatOrderRef) => void;
}

const ChatOrdersList = ({
  sessionId,
  title,
  orderHref,
  onAttachOrder,
}: ChatOrdersListProps) => {
  const { accessToken } = useUserContext();
  const t = useTranslations();

  const [stateSessionId, setStateSessionId] = useState(sessionId);
  const [orders, setOrders] = useState<ChatOrderRef[]>([]);
  const [loading, setLoading] = useState(Boolean(sessionId));
  const [error, setError] = useState(false);

  const accessTokenRef = useRef(accessToken);
  accessTokenRef.current = accessToken;
  const fetchSeqRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);

  // Drop stale orders synchronously on session switch so previous session
  // data never renders for the new session.
  if (stateSessionId !== sessionId) {
    setStateSessionId(sessionId);
    setOrders([]);
    setLoading(Boolean(sessionId));
    setError(false);
  }

  const cancelPendingFetch = useCallback(() => {
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
    fetchSeqRef.current += 1;
  }, []);

  const fetchOrders = useCallback(async (targetSessionId: string) => {
    if (!targetSessionId) return;
    if (abortRef.current) {
      abortRef.current.abort();
    }
    const controller = new AbortController();
    abortRef.current = controller;
    fetchSeqRef.current += 1;
    const seq = fetchSeqRef.current;

    setLoading(true);
    setError(false);

    try {
      const token = accessTokenRef.current;
      const res = await fetch(
        `${BASE_URL}/api/chat/orders?sessionId=${encodeURIComponent(targetSessionId)}`,
        {
          method: 'GET',
          headers: token ? { Authorization: `Bearer ${token}` } : undefined,
          signal: controller.signal,
        },
      );
      if (seq !== fetchSeqRef.current) return;
      if (!res.ok) {
        setError(true);
        setLoading(false);
        return;
      }
      const body: ResponseApi<ChatOrderRef[]> = await res.json();
      if (seq !== fetchSeqRef.current) return;
      if (!body?.success || !Array.isArray(body.data)) {
        setError(true);
        setLoading(false);
        return;
      }
      setOrders(body.data);
      setLoading(false);
    } catch {
      if (seq !== fetchSeqRef.current) return;
      setError(true);
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!sessionId) {
      cancelPendingFetch();
      setOrders([]);
      setLoading(false);
      setError(false);
      return undefined;
    }

    fetchOrders(sessionId);

    return () => {
      cancelPendingFetch();
    };
  }, [sessionId, fetchOrders, cancelPendingFetch]);

  const isCurrentSession = stateSessionId === sessionId;
  const visibleOrders = isCurrentSession ? orders : [];
  const visibleLoading = isCurrentSession ? loading : Boolean(sessionId);
  const visibleError = isCurrentSession ? error : false;

  return (
    <Box sx={{ minWidth: 0, flexShrink: 0 }}>
      <Typography
        component="h3"
        sx={{
          fontSize: '13px',
          fontWeight: 600,
          color: chatMeta,
          mb: '10px',
        }}
      >
        {title}
      </Typography>

      {visibleLoading && (
        <Box sx={{ display: 'flex', justifyContent: 'center', py: 3 }}>
          <CircularProgress size={24} sx={{ color: navy }} />
        </Box>
      )}

      {!visibleLoading && visibleError && (
        <Box
          sx={{
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: 1.5,
            py: 2,
            textAlign: 'center',
          }}
        >
          <Typography sx={{ color: chatMeta, fontSize: '13px' }}>
            {t('chatOrdersLoadFailed')}
          </Typography>
          <Button
            size="small"
            variant="outlined"
            onClick={() => fetchOrders(sessionId)}
            sx={{
              textTransform: 'none',
              borderColor: navy,
              color: navy,
              '&:hover': {
                borderColor: navy,
                backgroundColor: 'rgba(32, 22, 110, 0.06)',
              },
            }}
          >
            {t('tryAgain')}
          </Button>
        </Box>
      )}

      {!visibleLoading && !visibleError && visibleOrders.length === 0 && (
        <Typography
          sx={{
            color: chatMeta,
            fontSize: '13px',
            textAlign: 'center',
            py: 2,
          }}
        >
          {t('noOrdersFound')}
        </Typography>
      )}

      {!visibleLoading && !visibleError && visibleOrders.length > 0 && (
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          {visibleOrders.map((order) => (
            <Box key={order.id} sx={{ minWidth: 0 }}>
              <ChatOrderCard order={order} showDate />
              <ChatMentionActions
                href={orderHref(order)}
                label={`#${order.orderNumber}`}
                onAttach={
                  onAttachOrder ? () => onAttachOrder(order) : undefined
                }
              />
            </Box>
          ))}
        </Box>
      )}
    </Box>
  );
};

export default ChatOrdersList;
