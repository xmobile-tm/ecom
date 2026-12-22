import ChatOrderCard from '@/pages/components/chat/ChatOrderCard';
import ChatProductCard from '@/pages/components/chat/ChatProductCard';
import ChatReplyQuote from '@/pages/components/chat/ChatReplyQuote';
import {
  CHAT_MESSAGE_COUNTER_THRESHOLD,
  CHAT_MESSAGE_MAX_LENGTH,
} from '@/pages/lib/constants';
import { usePlatform } from '@/pages/lib/PlatformContext';
import type { ChatOrderRef, ChatProductRef } from '@/pages/lib/types';
import { chatClasses } from '@/styles/classMaps/components/chat';
import { chatComposerBar, chatMeta, hairline, ink, navy } from '@/styles/theme';
import { Box, IconButton, TextField, Typography } from '@mui/material';
import { Package, Send, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import React, { useEffect, useRef, useState } from 'react';

export interface ChatReplyDraft {
  author: string;
  content: string;
}

export interface ChatInputProps {
  onSendMessage: (content: string) => void;
  disabled?: boolean;
  replyDraft?: ChatReplyDraft | null;
  onCancelReply?: () => void;
  orderDraft?: ChatOrderRef | null;
  onCancelOrder?: () => void;
  productDraft?: ChatProductRef | null;
  onCancelProduct?: () => void;
  onAttach?: () => void;
}

const ChatInput = ({
  onSendMessage,
  disabled,
  replyDraft,
  onCancelReply,
  orderDraft,
  onCancelOrder,
  productDraft,
  onCancelProduct,
  onAttach,
}: ChatInputProps) => {
  const [message, setMessage] = useState('');
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const prevReplyDraftRef = useRef<ChatReplyDraft | null | undefined>(
    replyDraft,
  );
  const prevOrderDraftRef = useRef<ChatOrderRef | null | undefined>(orderDraft);
  const prevProductDraftRef = useRef<ChatProductRef | null | undefined>(
    productDraft,
  );
  const platform = usePlatform();
  const t = useTranslations();

  useEffect(() => {
    const replyChanged = Boolean(
      replyDraft && replyDraft !== prevReplyDraftRef.current,
    );
    const orderChanged = Boolean(
      orderDraft && orderDraft !== prevOrderDraftRef.current,
    );
    const productChanged = Boolean(
      productDraft && productDraft !== prevProductDraftRef.current,
    );
    prevReplyDraftRef.current = replyDraft;
    prevOrderDraftRef.current = orderDraft;
    prevProductDraftRef.current = productDraft;

    if ((replyChanged || orderChanged || productChanged) && !disabled) {
      inputRef.current?.focus();
    }
  }, [replyDraft, orderDraft, productDraft, disabled]);

  const { length } = message;
  const isOverLimit = length > CHAT_MESSAGE_MAX_LENGTH;
  const showCounter =
    length >= CHAT_MESSAGE_MAX_LENGTH - CHAT_MESSAGE_COUNTER_THRESHOLD;
  const canSend = Boolean(message.trim()) && !isOverLimit && !disabled;

  const handleSend = () => {
    if (!canSend) return;
    onSendMessage(message.trim());
    setMessage('');
    inputRef.current?.focus();
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      if (replyDraft && onCancelReply) {
        e.preventDefault();
        onCancelReply();
      }
      return;
    }
    if (e.key !== 'Enter' || e.shiftKey) return;
    if (e.nativeEvent.isComposing) return;
    if (
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(pointer: coarse)').matches
    ) {
      return;
    }
    e.preventDefault();
    handleSend();
  };

  const hasPreviews = Boolean(replyDraft || orderDraft || productDraft);

  return (
    <Box
      className={chatClasses.input.container[platform]}
      sx={{
        borderTop: `1px solid ${hairline}`,
        backgroundColor: chatComposerBar,
      }}
    >
      <Box
        sx={{
          width: '100%',
          maxWidth: platform === 'web' ? 760 : '100%',
          mx: 'auto',
        }}
      >
        {hasPreviews && (
          <Box
            sx={{
              display: 'flex',
              flexDirection: 'column',
              gap: '6px',
              mb: '8px',
            }}
          >
            {replyDraft && (
              <Box
                sx={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '6px',
                  minWidth: 0,
                }}
              >
                <Box sx={{ flex: 1, minWidth: 0 }}>
                  <ChatReplyQuote reply={replyDraft} />
                </Box>
                <IconButton
                  aria-label={t('chatCancelReply')}
                  onClick={onCancelReply}
                  size="small"
                  sx={{ flexShrink: 0, color: chatMeta }}
                >
                  <X size={16} aria-hidden="true" />
                </IconButton>
              </Box>
            )}
            {orderDraft && (
              <Box
                sx={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '6px',
                  minWidth: 0,
                }}
              >
                <Box sx={{ flex: 1, minWidth: 0 }}>
                  <ChatOrderCard order={orderDraft} />
                </Box>
                <IconButton
                  aria-label={t('chatRemoveOrder')}
                  onClick={onCancelOrder}
                  size="small"
                  sx={{ flexShrink: 0, color: chatMeta }}
                >
                  <X size={16} aria-hidden="true" />
                </IconButton>
              </Box>
            )}
            {productDraft && (
              <Box
                sx={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '6px',
                  minWidth: 0,
                }}
              >
                <Box sx={{ flex: 1, minWidth: 0 }}>
                  <ChatProductCard product={productDraft} />
                </Box>
                <IconButton
                  aria-label={t('chatRemoveProduct')}
                  onClick={onCancelProduct}
                  size="small"
                  sx={{ flexShrink: 0, color: chatMeta }}
                >
                  <X size={16} aria-hidden="true" />
                </IconButton>
              </Box>
            )}
          </Box>
        )}

        <Box
          className={chatClasses.input.row[platform]}
          sx={{ display: 'flex', alignItems: 'flex-end' }}
        >
          {onAttach && (
            <IconButton
              aria-label={t('chatAttachMention')}
              onClick={onAttach}
              disabled={Boolean(disabled)}
              sx={{
                width: 44,
                height: 44,
                mb: '2px',
                flexShrink: 0,
                borderRadius: '50%',
                backgroundColor: '#fff',
                border: `1px solid ${hairline}`,
                color: navy,
                '&:hover': {
                  backgroundColor: 'rgba(32, 22, 110, 0.06)',
                },
                '&.Mui-disabled': {
                  color: 'rgba(32, 22, 110, 0.35)',
                  backgroundColor: 'rgba(255, 255, 255, 0.6)',
                },
              }}
            >
              <Package size={20} aria-hidden="true" />
            </IconButton>
          )}

          <TextField
            inputRef={inputRef}
            fullWidth
            placeholder={t('chatTypeMessage')}
            variant="outlined"
            size="small"
            multiline
            maxRows={5}
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            onKeyDown={handleKeyDown}
            onFocus={(e) => {
              // Scroll input into view when keyboard appears on mobile
              if (platform === 'mobile') {
                setTimeout(() => {
                  e.target.scrollIntoView({
                    behavior: 'smooth',
                    block: 'center',
                  });
                }, 300); // Delay to allow keyboard animation
              }
            }}
            disabled={Boolean(disabled)}
            error={isOverLimit}
            inputProps={{
              'aria-invalid': isOverLimit,
              'aria-describedby': showCounter
                ? 'chat-input-counter'
                : undefined,
            }}
            sx={{
              '& .MuiOutlinedInput-root': {
                borderRadius: '24px',
                backgroundColor: '#fff',
                color: ink,
                fontSize: '16px',
                lineHeight: 1.4,
                minHeight: '48px',
                px: '16px',
                py: '10px',
                '& fieldset': {
                  border: `1px solid ${hairline}`,
                },
                '&:hover fieldset': {
                  borderColor: hairline,
                },
                '&.Mui-focused fieldset': {
                  borderColor: navy,
                  borderWidth: '1px',
                },
                ...(isOverLimit && {
                  '& fieldset': { borderColor: 'error.main' },
                  '&:hover fieldset': { borderColor: 'error.main' },
                  '&.Mui-focused fieldset': { borderColor: 'error.main' },
                }),
              },
              '& .MuiInputBase-input': {
                fontSize: '16px',
                padding: 0,
              },
            }}
          />
          <IconButton
            aria-label={t('chatSend')}
            className={chatClasses.input.button[platform]}
            onClick={handleSend}
            disabled={!canSend}
            sx={{
              width: 48,
              height: 48,
              flexShrink: 0,
              borderRadius: '50%',
              backgroundColor: navy,
              color: '#fff',
              '&:hover': { backgroundColor: '#1A1258' },
              '&.Mui-disabled': {
                backgroundColor: 'rgba(32, 22, 110, 0.35)',
                color: '#fff',
              },
            }}
          >
            <Send size={20} aria-hidden="true" />
          </IconButton>
        </Box>
        {showCounter && (
          <Box
            id="chat-input-counter"
            className={chatClasses.input.counter[platform]}
            sx={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
            }}
          >
            <Typography
              role="alert"
              variant="inherit"
              sx={{ color: 'error.main' }}
            >
              {isOverLimit
                ? t('chatMessageTooLong', {
                    count: length - CHAT_MESSAGE_MAX_LENGTH,
                  })
                : ''}
            </Typography>
            <Typography
              variant="inherit"
              sx={{
                flexShrink: 0,
                color: isOverLimit ? 'error.main' : chatMeta,
                fontVariantNumeric: 'tabular-nums',
              }}
            >
              {length}/{CHAT_MESSAGE_MAX_LENGTH}
            </Typography>
          </Box>
        )}
      </Box>
    </Box>
  );
};

export default ChatInput;
