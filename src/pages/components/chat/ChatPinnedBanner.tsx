import type { ChatPinnedMessage } from '@/pages/lib/types';
import { chatMeta, hairline, ink, navy } from '@/styles/theme';
import { Box, IconButton, Typography } from '@mui/material';
import { Pin, X } from 'lucide-react';
import { useTranslations } from 'next-intl';

export interface ChatPinnedBannerProps {
  pinned: ChatPinnedMessage;
  onOpen: () => void;
  onUnpin: () => void;
}

const oneLine = {
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
} as const;

export default function ChatPinnedBanner({
  pinned,
  onOpen,
  onUnpin,
}: ChatPinnedBannerProps) {
  const t = useTranslations();
  return (
    <Box
      sx={{
        display: 'flex',
        alignItems: 'center',
        flexShrink: 0,
        backgroundColor: '#fff',
        borderBottom: `1px solid ${hairline}`,
        pr: '4px',
      }}
    >
      <Box
        component="button"
        type="button"
        onClick={onOpen}
        sx={{
          flex: 1,
          minWidth: 0,
          minHeight: 52,
          display: 'flex',
          alignItems: 'center',
          gap: '12px',
          px: '16px',
          border: 'none',
          background: 'transparent',
          textAlign: 'left',
          font: 'inherit',
          cursor: 'pointer',
        }}
      >
        <Pin size={18} color={navy} aria-hidden="true" />
        <Box sx={{ minWidth: 0 }}>
          <Typography
            sx={{ ...oneLine, fontSize: '12px', fontWeight: 600, color: navy }}
          >
            {t('chatPinned')}
            {pinned.senderName && (
              <Box component="span" sx={{ color: chatMeta, fontWeight: 400 }}>
                {` · ${pinned.senderName}`}
              </Box>
            )}
          </Typography>
          <Typography sx={{ ...oneLine, fontSize: '14px', color: ink }}>
            {pinned.content}
          </Typography>
        </Box>
      </Box>
      <IconButton
        aria-label={t('chatUnpin')}
        onClick={onUnpin}
        sx={{ width: 44, height: 44, color: chatMeta }}
      >
        <X size={18} aria-hidden="true" />
      </IconButton>
    </Box>
  );
}
