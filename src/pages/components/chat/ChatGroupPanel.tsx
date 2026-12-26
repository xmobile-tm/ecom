import BASE_URL from '@/lib/ApiEndpoints';
import { STAFF_GROUP_SESSION_ID } from '@/lib/staffGroupChat';
import ChatMentionActions from '@/pages/components/chat/ChatMentionActions';
import ChatOrderCard from '@/pages/components/chat/ChatOrderCard';
import ChatProductCard from '@/pages/components/chat/ChatProductCard';
import { useChatContext } from '@/pages/lib/ChatContext';
import type {
  ChatGroupInfo,
  ChatOrderRef,
  ChatProductRef,
  ResponseApi,
} from '@/pages/lib/types';
import { useUserContext } from '@/pages/lib/UserContext';
import { parseName } from '@/pages/lib/utils';
import {
  chatMeta,
  hairline,
  ink,
  muted,
  navy,
  onlineGreen,
} from '@/styles/theme';
import {
  Box,
  Button,
  CircularProgress,
  IconButton,
  Typography,
} from '@mui/material';
import { X } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

const MAX_RECENT_MENTIONS = 5;

function mergeMentions<T extends { id: string }>(live: T[], fetched: T[]): T[] {
  const result: T[] = [];
  const seen = new Set<string>();
  const add = (item: T) => {
    if (result.length >= MAX_RECENT_MENTIONS || seen.has(item.id)) return;
    seen.add(item.id);
    result.push(item);
  };
  live.forEach(add);
  fetched.forEach(add);
  return result;
}

export interface ChatGroupPanelProps {
  onAttachOrder?: (order: ChatOrderRef) => void;
  onAttachProduct?: (product: ChatProductRef) => void;
  onClose?: () => void;
}

const ChatGroupPanel = ({
  onAttachOrder,
  onAttachProduct,
  onClose,
}: ChatGroupPanelProps) => {
  const { user, accessToken } = useUserContext();
  const { isConnected, onlineUserIds, messages } = useChatContext();
  const t = useTranslations();
  const locale = useLocale();

  const [groupInfo, setGroupInfo] = useState<ChatGroupInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  const accessTokenRef = useRef(accessToken);
  accessTokenRef.current = accessToken;
  const fetchSeqRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);

  const cancelPendingFetch = useCallback(() => {
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
    fetchSeqRef.current += 1;
  }, []);

  const fetchGroupInfo = useCallback(async () => {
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
      const res = await fetch(`${BASE_URL}/api/chat/group`, {
        method: 'GET',
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
        signal: controller.signal,
      });
      if (seq !== fetchSeqRef.current) return;
      if (!res.ok) {
        setError(true);
        setLoading(false);
        return;
      }
      const body: ResponseApi<ChatGroupInfo> = await res.json();
      if (seq !== fetchSeqRef.current) return;
      if (
        !body?.success ||
        !body.data ||
        !Array.isArray(body.data.members) ||
        !Array.isArray(body.data.orders) ||
        !Array.isArray(body.data.products)
      ) {
        setError(true);
        setLoading(false);
        return;
      }
      setGroupInfo(body.data);
      setLoading(false);
    } catch {
      if (seq !== fetchSeqRef.current) return;
      setError(true);
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchGroupInfo();
    return () => {
      cancelPendingFetch();
    };
  }, [fetchGroupInfo, cancelPendingFetch]);

  const sortedMembers = useMemo(() => {
    if (!groupInfo) return [];
    return [...groupInfo.members].sort((a, b) => {
      const aOnline = isConnected && Boolean(onlineUserIds?.has(a.id));
      const bOnline = isConnected && Boolean(onlineUserIds?.has(b.id));
      if (aOnline !== bOnline) {
        return aOnline ? -1 : 1;
      }
      return a.name.localeCompare(b.name, locale, { sensitivity: 'base' });
    });
  }, [groupInfo, isConnected, onlineUserIds, locale]);

  const { recentOrders, recentProducts } = useMemo(() => {
    const liveOrders: ChatOrderRef[] = [];
    const liveProducts: ChatProductRef[] = [];

    for (let i = messages.length - 1; i >= 0; i -= 1) {
      const msg = messages[i];
      if (
        msg.sessionId === STAFF_GROUP_SESSION_ID &&
        msg.status !== 'sending' &&
        msg.status !== 'error'
      ) {
        if (msg.order) liveOrders.push(msg.order);
        if (msg.product) liveProducts.push(msg.product);
      }
    }

    return {
      recentOrders: mergeMentions(liveOrders, groupInfo?.orders ?? []),
      recentProducts: mergeMentions(liveProducts, groupInfo?.products ?? []),
    };
  }, [messages, groupInfo]);

  const closeButton = onClose ? (
    <IconButton
      aria-label={t('close')}
      onClick={onClose}
      size="small"
      sx={{ color: chatMeta, flexShrink: 0, mt: '-4px', mr: '-4px' }}
    >
      <X size={18} aria-hidden="true" />
    </IconButton>
  ) : null;

  const hasMentions = recentOrders.length > 0 || recentProducts.length > 0;

  return (
    <Box
      sx={{
        display: 'flex',
        flexDirection: 'column',
        height: '100%',
        minHeight: 0,
        backgroundColor: '#fff',
        overflowY: 'auto',
        p: '16px',
        boxSizing: 'border-box',
      }}
    >
      {loading && (
        <>
          {closeButton && (
            <Box
              sx={{ display: 'flex', justifyContent: 'flex-end', mb: '4px' }}
            >
              {closeButton}
            </Box>
          )}
          <Box sx={{ display: 'flex', justifyContent: 'center', py: 3 }}>
            <CircularProgress size={24} sx={{ color: navy }} />
          </Box>
        </>
      )}

      {!loading && error && (
        <>
          {closeButton && (
            <Box
              sx={{ display: 'flex', justifyContent: 'flex-end', mb: '4px' }}
            >
              {closeButton}
            </Box>
          )}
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
              {t('chatGroupLoadFailed')}
            </Typography>
            <Button
              size="small"
              variant="outlined"
              onClick={fetchGroupInfo}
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
        </>
      )}

      {!loading && !error && groupInfo && (
        <>
          <Box
            sx={{
              pb: '14px',
              mb: '14px',
              borderBottom: `1px solid ${hairline}`,
              minWidth: 0,
              flexShrink: 0,
            }}
          >
            <Box
              sx={{
                display: 'flex',
                alignItems: 'flex-start',
                justifyContent: 'space-between',
                gap: '8px',
                mb: '10px',
                minWidth: 0,
              }}
            >
              <Typography
                component="h3"
                sx={{
                  fontSize: '13px',
                  fontWeight: 600,
                  color: chatMeta,
                }}
              >
                {t('chatGroupMembers')}
              </Typography>
              {closeButton}
            </Box>

            {!isConnected && (
              <Typography
                sx={{
                  fontSize: '12px',
                  color: chatMeta,
                  mb: '8px',
                  lineHeight: 1.4,
                }}
              >
                {t('chatConnecting')}
              </Typography>
            )}

            <Box
              component="ul"
              sx={{
                listStyle: 'none',
                m: 0,
                p: 0,
                display: 'flex',
                flexDirection: 'column',
                gap: '8px',
              }}
            >
              {sortedMembers.map((member) => {
                const isOnline =
                  isConnected && Boolean(onlineUserIds?.has(member.id));
                const displayName =
                  member.id === user?.id
                    ? `${member.name} (${t('chatYou')})`
                    : member.name;

                return (
                  <Box
                    key={member.id}
                    component="li"
                    sx={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: '8px',
                      minWidth: 0,
                    }}
                  >
                    <Box
                      sx={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '8px',
                        minWidth: 0,
                      }}
                    >
                      {isConnected && (
                        <Box
                          component="span"
                          aria-hidden="true"
                          data-presence-dot="true"
                          sx={{
                            width: 8,
                            height: 8,
                            borderRadius: '50%',
                            flexShrink: 0,
                            backgroundColor: isOnline ? onlineGreen : muted,
                          }}
                        />
                      )}
                      <Typography
                        noWrap
                        sx={{
                          fontSize: '13px',
                          fontWeight: 500,
                          color: ink,
                          lineHeight: 1.4,
                          minWidth: 0,
                        }}
                      >
                        {displayName}
                      </Typography>
                    </Box>
                    {isConnected && (
                      <Typography
                        component="span"
                        sx={{
                          fontSize: '12px',
                          color: chatMeta,
                          flexShrink: 0,
                          whiteSpace: 'nowrap',
                          lineHeight: 1.4,
                        }}
                      >
                        {isOnline ? t('chatOnline') : t('chatOffline')}
                      </Typography>
                    )}
                  </Box>
                );
              })}
            </Box>
          </Box>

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
              {t('chatRecentlyMentioned')}
            </Typography>

            {!hasMentions && (
              <Typography
                sx={{
                  color: chatMeta,
                  fontSize: '13px',
                  textAlign: 'center',
                  py: 2,
                }}
              >
                {t('chatNothingMentioned')}
              </Typography>
            )}

            {hasMentions && (
              <Box
                sx={{ display: 'flex', flexDirection: 'column', gap: '12px' }}
              >
                {recentOrders.map((order) => (
                  <Box key={`order-${order.id}`} sx={{ minWidth: 0 }}>
                    <ChatOrderCard order={order} showDate />
                    <ChatMentionActions
                      href={`/admin/orders/${order.id}`}
                      label={`#${order.orderNumber}`}
                      onAttach={
                        onAttachOrder ? () => onAttachOrder(order) : undefined
                      }
                    />
                  </Box>
                ))}
                {recentProducts.map((product) => (
                  <Box key={`product-${product.id}`} sx={{ minWidth: 0 }}>
                    <ChatProductCard product={product} />
                    <ChatMentionActions
                      href={`/product/${product.slug}`}
                      label={parseName(product.name, locale)}
                      onAttach={
                        onAttachProduct
                          ? () => onAttachProduct(product)
                          : undefined
                      }
                    />
                  </Box>
                ))}
              </Box>
            )}
          </Box>
        </>
      )}
    </Box>
  );
};

export default ChatGroupPanel;
