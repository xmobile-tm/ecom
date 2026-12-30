import { useChatContext } from '@/pages/lib/ChatContext';
import { useTypingIn } from '@/pages/lib/hooks/useChatTyping';
import { useChatHeaderPresence } from '@/pages/lib/hooks/useChatHeaderPresence';
import { navy, onlineGreen } from '@/styles/theme';
import { Box, Button, IconButton, Typography } from '@mui/material';
import { ArrowLeft, Headset, Users } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';

export interface HeaderIconButtonProps {
  'aria-label': string;
  onClick?: () => void;
  href?: string;
  children: ReactNode;
}

export function HeaderIconButton({
  'aria-label': ariaLabel,
  onClick,
  href,
  children,
}: HeaderIconButtonProps) {
  const sx = {
    width: 44,
    height: 44,
    flexShrink: 0,
    borderRadius: '999px',
    backgroundColor: 'transparent',
    color: '#fff',
    '&:hover': {
      backgroundColor: 'rgba(255, 255, 255, 0.12)',
    },
  };

  if (href) {
    return (
      <IconButton
        component="a"
        href={href}
        aria-label={ariaLabel}
        onClick={onClick}
        sx={sx}
      >
        {children}
      </IconButton>
    );
  }

  return (
    <IconButton aria-label={ariaLabel} onClick={onClick} sx={sx}>
      {children}
    </IconButton>
  );
}

export interface HeaderTextButtonProps {
  onClick: () => void;
  children: ReactNode;
}

export function HeaderTextButton({ onClick, children }: HeaderTextButtonProps) {
  return (
    <Button
      size="small"
      variant="text"
      onClick={onClick}
      sx={{
        color: '#fff',
        minWidth: 'auto',
        minHeight: '44px',
        px: 1.5,
        fontSize: '14px',
        fontWeight: 600,
        textTransform: 'none',
        '&:hover': {
          backgroundColor: 'rgba(255, 255, 255, 0.12)',
        },
      }}
    >
      {children}
    </Button>
  );
}

export interface ChatHeaderProps {
  isAdmin: boolean;
  onBack?: () => void;
  actions?: ReactNode;
}

const ChatHeader = ({ isAdmin, onBack, actions }: ChatHeaderProps) => {
  const t = useTranslations();
  const { showPresence, isStaffGroup, online, statusLabel, title } =
    useChatHeaderPresence(isAdmin);
  const { currentSession } = useChatContext();
  const typing = useTypingIn(currentSession?.id);
  let subtitle = statusLabel;
  if (typing) {
    subtitle =
      isAdmin && typing.name
        ? t('chatNameTyping', { name: typing.name })
        : t('chatTyping');
  }

  return (
    <Box
      sx={{
        backgroundColor: navy,
        display: 'flex',
        alignItems: 'center',
        gap: '8px',
        flexShrink: 0,
        minHeight: '64px',
        px: '8px',
      }}
    >
      {onBack && (
        <HeaderIconButton aria-label={t('chatBack')} onClick={onBack}>
          <ArrowLeft size={22} />
        </HeaderIconButton>
      )}

      {showPresence && (
        <Box
          sx={{ position: 'relative', width: 40, height: 40, flexShrink: 0 }}
        >
          <Box
            sx={{
              width: 40,
              height: 40,
              borderRadius: '999px',
              backgroundColor: 'rgba(255, 255, 255, 0.15)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            {isStaffGroup ? (
              <Users size={22} color="#fff" />
            ) : (
              <Headset size={22} color="#fff" />
            )}
          </Box>
          {online && !isStaffGroup && (
            <Box
              sx={{
                position: 'absolute',
                bottom: 0,
                right: 0,
                width: 11,
                height: 11,
                borderRadius: '999px',
                backgroundColor: onlineGreen,
                border: `2px solid ${navy}`,
              }}
            />
          )}
        </Box>
      )}

      <Box
        sx={{
          flexGrow: 1,
          minWidth: 0,
          pl: !onBack && !showPresence ? '8px' : 0,
        }}
      >
        <Typography
          noWrap
          sx={{
            fontSize: '16px',
            fontWeight: 600,
            color: '#fff',
            lineHeight: 1.25,
          }}
        >
          {title}
        </Typography>
        {showPresence && subtitle && (
          <Typography
            noWrap
            sx={{
              fontSize: '13px',
              fontWeight: 400,
              color: 'rgba(255, 255, 255, 0.8)',
              lineHeight: 1.25,
            }}
          >
            {subtitle}
          </Typography>
        )}
      </Box>

      {actions && (
        <Box sx={{ display: 'flex', alignItems: 'center', flexShrink: 0 }}>
          {actions}
        </Box>
      )}
    </Box>
  );
};

export default ChatHeader;
