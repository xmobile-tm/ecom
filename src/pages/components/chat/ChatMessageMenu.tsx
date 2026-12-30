import { CHAT_REACTIONS } from '@/lib/chatReactions';
import { ink, navy } from '@/styles/theme';
import { Box, MenuItem, Popover } from '@mui/material';
import { Copy, Forward, Pin, PinOff, Reply } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useRef } from 'react';

// The finger that opened the menu by long press lifts right after, and must
// not count as a tap outside it.
const IGNORE_CLOSE_MS = 500;

export interface ChatMessageMenuProps {
  anchorEl: HTMLElement;
  onClose: () => void;
  myReaction?: string;
  onReact?: (emoji: string | null) => void;
  onReply?: () => void;
  onCopy: () => void;
  onForward?: () => void;
  onPin?: () => void;
  isPinned?: boolean;
}

export default function ChatMessageMenu({
  anchorEl,
  onClose,
  myReaction,
  onReact,
  onReply,
  onCopy,
  onForward,
  onPin,
  isPinned,
}: ChatMessageMenuProps) {
  const t = useTranslations();
  const openedAtRef = useRef(Date.now());

  const run = (action: () => void) => () => {
    action();
    onClose();
  };
  const items = [
    onReply && { label: t('chatReply'), Icon: Reply, action: onReply },
    { label: t('chatCopy'), Icon: Copy, action: onCopy },
    onForward && { label: t('chatForward'), Icon: Forward, action: onForward },
    onPin && {
      label: t(isPinned ? 'chatUnpin' : 'chatPin'),
      Icon: isPinned ? PinOff : Pin,
      action: onPin,
    },
  ].filter((item) => !!item);

  return (
    <Popover
      open
      anchorEl={anchorEl}
      onClose={(_event, reason) => {
        if (
          reason === 'backdropClick' &&
          Date.now() - openedAtRef.current < IGNORE_CLOSE_MS
        ) {
          return;
        }
        onClose();
      }}
      anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}
      transformOrigin={{ vertical: 'top', horizontal: 'center' }}
      // Above the full-screen phone chat (1300)
      sx={{ zIndex: 1400 }}
      PaperProps={{ sx: { borderRadius: '14px', mt: '4px' } }}
    >
      {onReact && (
        <Box sx={{ display: 'flex', px: '6px', pt: '6px' }}>
          {CHAT_REACTIONS.map((emoji) => {
            const mine = myReaction === emoji;
            return (
              <Box
                key={emoji}
                component="button"
                type="button"
                aria-label={t('chatReactWith', { emoji })}
                aria-pressed={mine}
                onClick={run(() => onReact(mine ? null : emoji))}
                sx={{
                  width: 44,
                  height: 44,
                  border: 'none',
                  borderRadius: '50%',
                  fontSize: '24px',
                  lineHeight: 1,
                  cursor: 'pointer',
                  backgroundColor: mine
                    ? 'rgba(32, 22, 110, 0.14)'
                    : 'transparent',
                  '&:hover': { backgroundColor: 'rgba(32, 22, 110, 0.08)' },
                }}
              >
                {emoji}
              </Box>
            );
          })}
        </Box>
      )}
      <Box role="menu" sx={{ py: '6px' }}>
        {items.map(({ label, Icon, action }) => (
          <MenuItem
            key={label}
            onClick={run(action)}
            sx={{
              minHeight: 44,
              gap: '12px',
              fontSize: '15px',
              fontFamily: 'inherit',
              color: ink,
            }}
          >
            <Icon size={18} color={navy} aria-hidden="true" />
            {label}
          </MenuItem>
        ))}
      </Box>
    </Popover>
  );
}
