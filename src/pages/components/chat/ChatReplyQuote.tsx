import { chatMeta, ink, navy } from '@/styles/theme';
import { Box, Typography } from '@mui/material';
import { useTranslations } from 'next-intl';

export interface ChatReplyQuoteProps {
  reply: { author: string; content: string } | null;
  onClick?: () => void;
}

const baseContainerSx = {
  display: 'block',
  width: '100%',
  minWidth: 0,
  maxWidth: '100%',
  boxSizing: 'border-box',
  textAlign: 'left',
  border: 'none',
  borderLeft: `3px solid ${navy}`,
  borderRadius: '6px',
  backgroundColor: 'rgba(32, 22, 110, 0.06)',
  px: '8px',
  py: '5px',
  overflow: 'hidden',
  fontFamily: 'inherit',
};

const ChatReplyQuote = ({ reply, onClick }: ChatReplyQuoteProps) => {
  const t = useTranslations();

  if (!reply) {
    return (
      <Box sx={baseContainerSx}>
        <Typography
          sx={{
            color: chatMeta,
            fontSize: '13px',
            lineHeight: 1.35,
            fontStyle: 'italic',
          }}
        >
          {t('chatMessageDeleted')}
        </Typography>
      </Box>
    );
  }

  const inner = (
    <>
      {reply.author && (
        <Typography
          sx={{
            color: navy,
            fontSize: '12px',
            fontWeight: 600,
            lineHeight: 1.3,
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
          }}
        >
          {reply.author}
        </Typography>
      )}
      <Typography
        sx={{
          color: ink,
          fontSize: '13px',
          lineHeight: 1.35,
          display: '-webkit-box',
          WebkitLineClamp: 2,
          WebkitBoxOrient: 'vertical',
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          wordBreak: 'break-word',
        }}
      >
        {reply.content}
      </Typography>
    </>
  );

  if (onClick) {
    return (
      <Box
        component="button"
        type="button"
        onClick={onClick}
        sx={{
          ...baseContainerSx,
          cursor: 'pointer',
          transition: 'background-color 150ms ease',
          '&:hover': {
            backgroundColor: 'rgba(32, 22, 110, 0.11)',
          },
          '&:focus-visible': {
            outline: `2px solid ${navy}`,
            outlineOffset: '1px',
          },
        }}
      >
        {inner}
      </Box>
    );
  }

  return <Box sx={baseContainerSx}>{inner}</Box>;
};

export default ChatReplyQuote;
