import { useForwardMessage } from '@/pages/lib/hooks/useForwardMessage';
import type { ChatMessage } from '@/pages/lib/types';
import {
  chatError,
  chatMeta,
  fill,
  fontClassName,
  ink,
  navy,
} from '@/styles/theme';
import {
  Box,
  Button,
  Dialog,
  IconButton,
  TextField,
  Typography,
} from '@mui/material';
import { X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';

const COMMENT_MAX_LENGTH = 1000;

export interface ChatForwardDialogProps {
  message: ChatMessage;
  customerName: string;
  onClose: () => void;
  onForwarded: () => void;
}

export default function ChatForwardDialog({
  message,
  customerName,
  onClose,
  onForwarded,
}: ChatForwardDialogProps) {
  const t = useTranslations();
  const forward = useForwardMessage();
  const [comment, setComment] = useState('');
  const [sending, setSending] = useState(false);
  const [failed, setFailed] = useState(false);

  const handleSend = async () => {
    if (!message.messageId || sending) return;
    setSending(true);
    setFailed(false);
    const ok = await forward(message.messageId, comment.trim());
    setSending(false);
    if (ok) onForwarded();
    else setFailed(true);
  };

  return (
    <Dialog
      open
      onClose={onClose}
      fullWidth
      maxWidth="xs"
      // Above the full-screen phone chat (1300)
      sx={{ zIndex: 1400 }}
      PaperProps={{
        className: fontClassName.className,
        sx: {
          borderRadius: '16px',
          m: '16px',
          p: '16px',
          '& .MuiTypography-root, & .MuiInputBase-root, & .MuiButton-root': {
            fontFamily: 'inherit',
          },
        },
      }}
      aria-labelledby="chat-forward-title"
    >
      <Box sx={{ display: 'flex', alignItems: 'center', mb: '12px' }}>
        <Typography
          id="chat-forward-title"
          component="h2"
          sx={{ flex: 1, fontSize: '17px', fontWeight: 600, color: ink }}
        >
          {t('chatForward')}
        </Typography>
        <IconButton aria-label={t('close')} onClick={onClose} size="small">
          <X size={20} aria-hidden="true" />
        </IconButton>
      </Box>
      <Box
        sx={{
          backgroundColor: fill,
          borderLeft: `3px solid ${navy}`,
          borderRadius: '8px',
          px: '12px',
          py: '8px',
          mb: '12px',
        }}
      >
        <Typography sx={{ fontSize: '13px', fontWeight: 600, color: navy }}>
          {customerName}
        </Typography>
        <Typography
          sx={{
            fontSize: '14px',
            color: chatMeta,
            overflowWrap: 'anywhere',
            display: '-webkit-box',
            WebkitLineClamp: 4,
            WebkitBoxOrient: 'vertical',
            overflow: 'hidden',
          }}
        >
          {message.content}
        </Typography>
      </Box>
      <TextField
        fullWidth
        multiline
        maxRows={4}
        placeholder={t('chatForwardComment')}
        value={comment}
        onChange={(e) => setComment(e.target.value)}
        inputProps={{
          maxLength: COMMENT_MAX_LENGTH,
          'aria-label': t('chatForwardComment'),
        }}
        sx={{ '& .MuiInputBase-input': { fontSize: '16px' } }}
      />
      {failed && (
        <Typography
          role="alert"
          sx={{ mt: '8px', fontSize: '13px', color: chatError }}
        >
          {t('chatNotSent')}
        </Typography>
      )}
      <Button
        variant="contained"
        onClick={handleSend}
        disabled={sending}
        sx={{
          mt: '16px',
          minHeight: 44,
          borderRadius: '999px',
          textTransform: 'none',
          fontWeight: 600,
          backgroundColor: navy,
          '&:hover': { backgroundColor: '#1A1258' },
        }}
      >
        {t('chatSend')}
      </Button>
    </Dialog>
  );
}
