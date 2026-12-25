import { usePlatform } from '@/pages/lib/PlatformContext';
import { chatClasses } from '@/styles/classMaps/components/chat';
import { chatMeta, hairline, ink, navy } from '@/styles/theme';
import { alpha, Box, Typography } from '@mui/material';
import { Headset } from 'lucide-react';
import { useTranslations } from 'next-intl';

const ChatWelcomeBanner = () => {
  const t = useTranslations();
  const platform = usePlatform();
  const classes = chatClasses.chatWindow.welcomeBanner;

  return (
    <Box
      sx={{
        display: 'flex',
        justifyContent: 'center',
        px: 2,
        py: 3,
        my: 'auto',
      }}
    >
      <Box
        className={classes.container[platform]}
        sx={{
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          backgroundColor: '#fff',
          borderRadius: '12px',
          border: `1px solid ${hairline}`,
          boxShadow: '0 2px 12px rgba(20, 16, 60, 0.06)',
          maxWidth: 360,
          width: '100%',
        }}
      >
        <Box
          className={classes.iconWrapper[platform]}
          sx={{
            borderRadius: '50%',
            backgroundColor: alpha(navy, 0.1),
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Headset size={24} color={navy} aria-hidden="true" />
        </Box>

        <Typography
          className={classes.title[platform]}
          sx={{ color: ink, textAlign: 'center' }}
        >
          {t('chatCustomerSupport')}
        </Typography>

        <Typography
          className={classes.message[platform]}
          sx={{ color: chatMeta, textAlign: 'center' }}
        >
          {t('chatWelcomeMessage')}
        </Typography>
      </Box>
    </Box>
  );
};

export default ChatWelcomeBanner;
