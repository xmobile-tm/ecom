import {
  CHAT_MESSAGE_COUNTER_THRESHOLD,
  CHAT_MESSAGE_MAX_LENGTH,
} from '@/pages/lib/constants';
import { usePlatform } from '@/pages/lib/PlatformContext';
import { chatClasses } from '@/styles/classMaps/components/chat';
import { chatComposerBar, chatMeta, hairline, ink, navy } from '@/styles/theme';
import { Box, IconButton, TextField, Typography } from '@mui/material';
import { Send } from 'lucide-react';
import { useTranslations } from 'next-intl';
import React, { useRef, useState } from 'react';

interface ChatInputProps {
  onSendMessage: (content: string) => void;
  disabled?: boolean;
}

const ChatInput = ({ onSendMessage, disabled }: ChatInputProps) => {
  const [message, setMessage] = useState('');
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const platform = usePlatform();
  const t = useTranslations();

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
        <Box
          className={chatClasses.input.row[platform]}
          sx={{ display: 'flex', alignItems: 'flex-end' }}
        >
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
