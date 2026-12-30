import type { MentionPerson } from '@/lib/chatMentions';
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
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';

const useIsomorphicLayoutEffect =
  typeof window !== 'undefined' ? useLayoutEffect : useEffect;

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
  onTyping?: () => void;
  /** People offered after typing "@". */
  mentionPeople?: MentionPerson[];
  initialText?: string;
  onTextChange?: (text: string) => void;
}

const MENTION_LIMIT = 6;
const MENTION_QUERY = /(?:^|\s)@([^\s@]{0,30})$/;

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
  onTyping,
  mentionPeople,
  initialText,
  onTextChange,
}: ChatInputProps) => {
  const [message, setMessage] = useState(initialText ?? '');
  const updateMessage = (next: string) => {
    setMessage(next);
    onTextChange?.(next);
  };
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

  const [mentionQuery, setMentionQuery] = useState<string | null>(null);
  const [mentionIndex, setMentionIndex] = useState(0);
  const mentionMatches =
    mentionQuery === null
      ? []
      : (mentionPeople ?? [])
          .filter((person) =>
            person.name
              .toLowerCase()
              .split(/\s+/)
              .some((word) => word.startsWith(mentionQuery)),
          )
          .slice(0, MENTION_LIMIT);

  const updateMentionQuery = (value: string, caret: number | null) => {
    if (!mentionPeople?.length) return;
    const match = MENTION_QUERY.exec(value.slice(0, caret ?? value.length));
    setMentionQuery(match ? match[1].toLowerCase() : null);
    setMentionIndex(0);
  };

  const pendingCaretRef = useRef<number | null>(null);

  const insertMention = (person: MentionPerson) => {
    const input = inputRef.current;
    const caret = input?.selectionStart ?? message.length;
    const at = message.slice(0, caret).lastIndexOf('@');
    if (at < 0) return;
    const head = `${message.slice(0, at)}@${person.name.trim()} `;
    pendingCaretRef.current = head.length;
    updateMessage(head + message.slice(caret));
    setMentionQuery(null);
  };

  // Place the caret as soon as the new text is in the field, before the next
  // keystroke, so a later caret move can't push typed letters out of order.
  useIsomorphicLayoutEffect(() => {
    const caret = pendingCaretRef.current;
    if (caret === null) return;
    pendingCaretRef.current = null;
    inputRef.current?.focus();
    inputRef.current?.setSelectionRange(caret, caret);
  });

  const { length } = message;
  const isOverLimit = length > CHAT_MESSAGE_MAX_LENGTH;
  const showCounter =
    length >= CHAT_MESSAGE_MAX_LENGTH - CHAT_MESSAGE_COUNTER_THRESHOLD;
  const canSend = Boolean(message.trim()) && !isOverLimit && !disabled;

  const handleSend = () => {
    if (!canSend) return;
    onSendMessage(message.trim());
    updateMessage('');
    setMentionQuery(null);
    inputRef.current?.focus();
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (mentionMatches.length > 0) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const step = e.key === 'ArrowDown' ? 1 : -1;
        setMentionIndex(
          (i) => (i + step + mentionMatches.length) % mentionMatches.length,
        );
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        insertMention(mentionMatches[mentionIndex] ?? mentionMatches[0]);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        setMentionQuery(null);
        return;
      }
    }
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

        {mentionMatches.length > 0 && (
          <Box
            role="listbox"
            aria-label={t('chatGroupMembers')}
            sx={{
              mb: '8px',
              backgroundColor: '#fff',
              border: `1px solid ${hairline}`,
              borderRadius: '12px',
              overflow: 'hidden',
            }}
          >
            {mentionMatches.map((person, index) => (
              <Box
                key={person.id}
                component="button"
                type="button"
                role="option"
                aria-selected={index === mentionIndex}
                // Keeps the keyboard open on phones
                onMouseDown={(e: React.MouseEvent) => e.preventDefault()}
                onClick={() => insertMention(person)}
                sx={{
                  display: 'block',
                  width: '100%',
                  minHeight: 44,
                  px: '14px',
                  border: 'none',
                  textAlign: 'left',
                  font: 'inherit',
                  fontSize: '15px',
                  color: ink,
                  cursor: 'pointer',
                  backgroundColor:
                    index === mentionIndex
                      ? 'rgba(32, 22, 110, 0.08)'
                      : 'transparent',
                }}
              >
                {person.name}
              </Box>
            ))}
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
            onChange={(e) => {
              updateMessage(e.target.value);
              updateMentionQuery(e.target.value, e.target.selectionStart);
              if (e.target.value.trim()) onTyping?.();
            }}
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
