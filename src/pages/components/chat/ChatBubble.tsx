import { formatChatTime, messageDate } from '@/pages/lib/chatFormat';
import { ChatMessage } from '@/pages/lib/types';
import { linkify } from '@/pages/lib/utils';
import { chatBubbleOut, chatError, chatMeta, ink, navy } from '@/styles/theme';
import { Box, Typography } from '@mui/material';
import { AlertCircle, Check, Clock } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { KeyboardEvent } from 'react';

export interface ChatBubbleProps {
  message: ChatMessage;
  isMe: boolean;
  outgoing: boolean;
  firstInRun: boolean;
  showSender: boolean;
  onRetry?: (tempId: string) => void;
}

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
      sx={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: outgoing ? 'flex-end' : 'flex-start',
        mt: firstInRun ? '8px' : '2px',
        px: '12px',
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
          boxShadow: outgoing ? 'none' : '0 1px 1px rgba(0,0,0,.04)',
          maxWidth: { xs: '78%', md: '65%' },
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
          {linkify(message.content)}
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
              aria-label={t('chatSent')}
              sx={{ display: 'inline-flex', alignItems: 'center' }}
            >
              <Check size={14} aria-hidden="true" />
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
