import { chatMeta, navy } from '@/styles/theme';
import { Box, Button } from '@mui/material';
import { useTranslations } from 'next-intl';
import Link from 'next/link';

export interface ChatMentionActionsProps {
  href: string;
  label: string;
  onAttach?: () => void;
}

const ChatMentionActions = ({
  href,
  label,
  onAttach,
}: ChatMentionActionsProps) => {
  const t = useTranslations();

  return (
    <Box
      sx={{
        display: 'flex',
        alignItems: 'center',
        flexWrap: 'wrap',
        gap: '4px',
        mt: '4px',
      }}
    >
      {onAttach && (
        <Button
          size="small"
          variant="text"
          onClick={onAttach}
          aria-label={`${t('chatAttachOrder')} ${label}`}
          sx={{
            textTransform: 'none',
            fontSize: '12px',
            fontWeight: 600,
            color: navy,
            minWidth: 'auto',
            px: '8px',
            py: '2px',
            '&:hover': {
              backgroundColor: 'rgba(32, 22, 110, 0.06)',
            },
          }}
        >
          {t('chatAttachOrder')}
        </Button>
      )}
      <Button
        component={Link}
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        size="small"
        variant="text"
        aria-label={`${t('chatOpenOrder')} ${label}`}
        sx={{
          textTransform: 'none',
          fontSize: '12px',
          fontWeight: 600,
          color: chatMeta,
          minWidth: 'auto',
          px: '8px',
          py: '2px',
          '&:hover': {
            color: navy,
            backgroundColor: 'rgba(32, 22, 110, 0.06)',
          },
        }}
      >
        {t('chatOpenOrder')}
      </Button>
    </Box>
  );
};

export default ChatMentionActions;
