import { splitMentions, type MentionPerson } from '@/lib/chatMentions';
import { orderUpdateStatus } from '@/lib/orderUpdateMessage';
import ChatOrderCard from '@/pages/components/chat/ChatOrderCard';
import ChatProductCard from '@/pages/components/chat/ChatProductCard';
import ChatReplyQuote from '@/pages/components/chat/ChatReplyQuote';
import { formatChatTime, messageDate } from '@/pages/lib/chatFormat';
import { useSwipeToReply } from '@/pages/lib/hooks/useSwipeToReply';
import type { ChatMessage } from '@/pages/lib/types';
import { linkify } from '@/pages/lib/utils';
import { chatBubbleOut, chatError, chatMeta, ink, navy } from '@/styles/theme';
import { Box, IconButton, Typography } from '@mui/material';
import type { UserOrderStatus } from '@prisma/client';
import {
  AlertCircle,
  Check,
  CheckCheck,
  Clock,
  Forward,
  Reply,
} from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import Link from 'next/link';
import { Fragment, KeyboardEvent, ReactNode, useCallback } from 'react';

export interface ChatBubbleProps {
  message: ChatMessage;
  isMe: boolean;
  outgoing: boolean;
  firstInRun: boolean;
  showSender: boolean;
  onRetry?: (tempId: string) => void;
  replyAuthor?: string;
  orderHref?: string;
  productHref?: string;
  onReply?: (m: ChatMessage) => void;
  onJumpToReply?: (messageId: string) => void;
  highlighted?: boolean;
  onForward?: (m: ChatMessage) => void;
  /** People whose "@Name" is highlighted. */
  mentionPeople?: MentionPerson[];
  myId?: string;
  /** Customer chat a forwarded message came from. */
  sourceChatHref?: string;
}

function renderText(
  content: string,
  people?: MentionPerson[],
  myId?: string,
): ReactNode {
  if (!people?.length) return linkify(content);
  return splitMentions(content, people).map((part, i) =>
    part.userIds ? (
      <Box
        // eslint-disable-next-line react/no-array-index-key
        key={i}
        component="span"
        sx={{
          color: navy,
          fontWeight: 600,
          ...(myId && part.userIds.includes(myId)
            ? {
                backgroundColor: 'rgba(32, 22, 110, 0.14)',
                borderRadius: '4px',
                px: '3px',
              }
            : {}),
        }}
      >
        {part.text}
      </Box>
    ) : (
      // eslint-disable-next-line react/no-array-index-key
      <Fragment key={i}>{linkify(part.text)}</Fragment>
    ),
  );
}

const ORDER_STATUS_LABEL_KEY: Record<UserOrderStatus, string> = {
  PENDING: 'pending',
  IN_PROGRESS: 'inProgress',
  ON_THE_WAY: 'onTheWay',
  COMPLETED: 'completed',
  USER_CANCELLED: 'userCancelled',
  ADMIN_CANCELLED: 'adminCancelled',
};

function getBubbleRadius(outgoing: boolean, firstInRun: boolean): string {
  if (!firstInRun) {
    return '8px';
  }
  return outgoing ? '8px 0 8px 8px' : '0 8px 8px 8px';
}

const ChatBubble = ({
  message,
  isMe,
  outgoing,
  firstInRun,
  showSender,
  onRetry,
  replyAuthor,
  orderHref,
  productHref,
  onReply,
  onJumpToReply,
  highlighted,
  onForward,
  mentionPeople,
  myId,
  sourceChatHref,
}: ChatBubbleProps) => {
  const locale = useLocale();
  const t = useTranslations();

  const backgroundColor = outgoing ? chatBubbleOut : '#fff';
  const effectiveStatus =
    message.status ?? (message.messageId ? 'sent' : undefined);
  const isFailed = isMe && effectiveStatus === 'error';

  const borderRadius = getBubbleRadius(outgoing, firstInRun);

  const tailSx = firstInRun
    ? {
        '&::before': {
          content: '""',
          position: 'absolute',
          top: 0,
          ...(outgoing
            ? {
                right: '-8px',
                borderRight: '8px solid transparent',
              }
            : {
                left: '-8px',
                borderLeft: '8px solid transparent',
              }),
          width: 0,
          height: 0,
          borderTop: `10px solid ${backgroundColor}`,
        },
      }
    : undefined;

  const time = formatChatTime(messageDate(message), locale);
  const hasStatusIcon = isMe && Boolean(effectiveStatus);
  const updateStatus = orderUpdateStatus(message);
  const bodyContent = updateStatus
    ? `${t('orderStatus')}: ${t(ORDER_STATUS_LABEL_KEY[updateStatus])}`
    : renderText(message.content, mentionPeople, myId);
  // On a customer's own message isRead means "answered", not "seen".
  const isSeen = Boolean(message.isRead) && message.senderRole !== 'FREE';

  const hasQuote = Boolean(message.replyToId || message.replyTo);
  const hasOrder = Boolean(message.orderId || message.order);
  const hasProduct = Boolean(message.productId || message.product);
  const replyData = message.replyTo
    ? {
        author: replyAuthor ?? message.replyTo.senderName ?? '',
        content: message.replyTo.content,
      }
    : null;
  const orderData = message.order ?? null;
  const productData = message.product ?? null;
  const handleJump =
    !isFailed && message.replyTo && onJumpToReply
      ? () => onJumpToReply(message.replyTo!.messageId)
      : undefined;
  const effectiveOrderHref = !isFailed && orderData ? orderHref : undefined;
  const effectiveProductHref =
    !isFailed && productData ? productHref : undefined;
  const showReplyButton = Boolean(onReply && message.messageId && !isFailed);

  const handleSwipeReply = useCallback(() => {
    if (onReply && message.messageId && !isFailed) {
      onReply(message);
    }
  }, [isFailed, message, onReply]);

  const { rowRef, contentRef, iconRef, handlers } = useSwipeToReply({
    enabled: showReplyButton,
    onReply: handleSwipeReply,
  });

  let bubbleBoxShadow = '0 1px 1px rgba(0,0,0,.04)';
  if (highlighted) {
    bubbleBoxShadow = `0 0 0 2px ${navy}`;
  } else if (outgoing) {
    bubbleBoxShadow = 'none';
  }

  const handleRetry = () => {
    if (isFailed && message.tempId && onRetry) {
      onRetry(message.tempId);
    }
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      handleRetry();
    }
  };

  return (
    <Box
      ref={rowRef}
      {...handlers}
      data-message-id={message.messageId || undefined}
      data-highlighted={highlighted ? 'true' : undefined}
      sx={{
        position: 'relative',
        overflow: 'hidden',
        touchAction: showReplyButton ? 'pan-y' : undefined,
        display: 'flex',
        flexDirection: 'column',
        alignItems: outgoing ? 'flex-end' : 'flex-start',
        mt: firstInRun ? '8px' : '2px',
        px: '12px',
        py: highlighted ? '2px' : 0,
        borderRadius: '8px',
        backgroundColor: highlighted
          ? 'rgba(32, 22, 110, 0.12)'
          : 'transparent',
        transition: 'background-color 300ms ease',
        '@media (pointer: fine)': {
          '& .chat-reply-btn': {
            opacity: 0.25,
            transition: 'opacity 150ms ease',
          },
          '&:hover .chat-reply-btn, &:focus-within .chat-reply-btn': {
            opacity: 1,
          },
        },
      }}
    >
      {showReplyButton && (
        <Box
          aria-hidden="true"
          sx={{
            position: 'absolute',
            left: '12px',
            top: 0,
            bottom: 0,
            display: 'flex',
            alignItems: 'center',
            pointerEvents: 'none',
          }}
        >
          <Box
            ref={iconRef}
            aria-hidden="true"
            sx={{
              width: 32,
              height: 32,
              borderRadius: '50%',
              backgroundColor: 'rgba(32, 22, 110, 0.12)',
              color: navy,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              opacity: 0,
              pointerEvents: 'none',
            }}
          >
            <Reply size={16} aria-hidden="true" />
          </Box>
        </Box>
      )}
      <Box
        ref={contentRef}
        sx={{
          position: 'relative',
          display: 'flex',
          alignItems: 'center',
          flexDirection: outgoing ? 'row-reverse' : 'row',
          justifyContent: 'flex-start',
          gap: '4px',
          width: '100%',
        }}
      >
        <Box
          role={isFailed ? 'button' : undefined}
          tabIndex={isFailed ? 0 : undefined}
          aria-label={isFailed ? t('chatNotSent') : undefined}
          onClick={isFailed ? handleRetry : undefined}
          onKeyDown={isFailed ? handleKeyDown : undefined}
          sx={{
            position: 'relative',
            backgroundColor,
            color: ink,
            borderRadius,
            boxShadow: bubbleBoxShadow,
            maxWidth: { xs: '78%', md: '65%' },
            minWidth: 0,
            px: '10px',
            py: '6px',
            cursor: isFailed ? 'pointer' : 'default',
            ...tailSx,
          }}
        >
          {showSender && message.senderName && (
            <Typography
              sx={{
                color: navy,
                fontSize: '13px',
                fontWeight: 600,
                lineHeight: 1.3,
                mb: '2px',
              }}
            >
              {message.senderName}
            </Typography>
          )}

          {hasQuote && (
            <Box sx={{ mb: '6px', minWidth: 0 }}>
              <ChatReplyQuote reply={replyData} onClick={handleJump} />
            </Box>
          )}

          {hasOrder && (
            <Box sx={{ mb: '6px', minWidth: 0 }}>
              <ChatOrderCard order={orderData} href={effectiveOrderHref} />
            </Box>
          )}

          {hasProduct && (
            <Box sx={{ mb: '6px', minWidth: 0 }}>
              <ChatProductCard
                product={productData}
                href={effectiveProductHref}
              />
            </Box>
          )}

          {sourceChatHref && (
            <Typography
              component={Link}
              href={sourceChatHref}
              sx={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '4px',
                minHeight: 32,
                fontSize: '13px',
                fontWeight: 600,
                color: navy,
                textDecoration: 'none',
              }}
            >
              <Forward size={14} aria-hidden="true" />
              {t('chatOpenCustomerChat')}
            </Typography>
          )}

          <Typography
            component="div"
            sx={{
              color: ink,
              fontSize: '15px',
              lineHeight: 1.4,
              fontWeight: 400,
              wordBreak: 'break-word',
              whiteSpace: 'pre-wrap',
            }}
          >
            {bodyContent}
            <Box
              component="span"
              aria-hidden="true"
              sx={{
                display: 'inline-block',
                width: hasStatusIcon ? '76px' : '56px',
                height: '1em',
                verticalAlign: 'bottom',
              }}
            />
          </Typography>

          <Box
            sx={{
              position: 'absolute',
              right: '8px',
              bottom: '5px',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '3px',
              fontSize: '12px',
              lineHeight: 1,
              color: chatMeta,
              whiteSpace: 'nowrap',
            }}
          >
            <Box component="span">{time}</Box>
            {isMe && effectiveStatus === 'sending' && (
              <Box
                component="span"
                role="img"
                aria-label={t('chatSending')}
                sx={{ display: 'inline-flex', alignItems: 'center' }}
              >
                <Clock size={14} aria-hidden="true" />
              </Box>
            )}
            {isMe && effectiveStatus === 'sent' && (
              <Box
                component="span"
                role="img"
                aria-label={t(isSeen ? 'chatSeen' : 'chatSent')}
                sx={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  ...(isSeen ? { color: '#1565C0' } : {}),
                }}
              >
                {isSeen ? (
                  <CheckCheck size={14} aria-hidden="true" />
                ) : (
                  <Check size={14} aria-hidden="true" />
                )}
              </Box>
            )}
            {isFailed && (
              <Box
                component="span"
                aria-hidden="true"
                sx={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  color: chatError,
                }}
              >
                <AlertCircle size={14} />
              </Box>
            )}
          </Box>
        </Box>

        {showReplyButton && onReply && (
          <IconButton
            className="chat-reply-btn"
            aria-label={t('chatReply')}
            onClick={() => onReply(message)}
            sx={{
              width: 36,
              height: 36,
              flexShrink: 0,
              color: chatMeta,
              '&:hover': {
                color: navy,
                backgroundColor: 'rgba(32, 22, 110, 0.08)',
              },
            }}
          >
            <Reply size={16} aria-hidden="true" />
          </IconButton>
        )}
        {onForward && message.messageId && (
          <IconButton
            className="chat-reply-btn"
            aria-label={t('chatForward')}
            onClick={() => onForward(message)}
            sx={{
              width: 36,
              height: 36,
              flexShrink: 0,
              color: chatMeta,
              '&:hover': {
                color: navy,
                backgroundColor: 'rgba(32, 22, 110, 0.08)',
              },
            }}
          >
            <Forward size={16} aria-hidden="true" />
          </IconButton>
        )}
      </Box>

      {isFailed && (
        <Typography
          sx={{
            color: chatError,
            fontSize: '12px',
            lineHeight: 1.3,
            mt: '2px',
          }}
        >
          {t('chatNotSent')}
        </Typography>
      )}
    </Box>
  );
};

export default ChatBubble;
