import ChatOrdersList from '@/pages/components/chat/ChatOrdersList';
import { SUPPORT_PHONES } from '@/pages/lib/constants';
import type { ChatOrderRef, ChatSession } from '@/pages/lib/types';
import { chatMeta, hairline, ink, navy } from '@/styles/theme';
import { Box, Typography } from '@mui/material';
import { useTranslations } from 'next-intl';

export interface ChatSupportPanelProps {
  session?: ChatSession;
  onAttachOrder?: (order: ChatOrderRef) => void;
}

const customerOrderHref = (order: ChatOrderRef) => `/orders/${order.id}`;

const ChatSupportPanel = ({
  session,
  onAttachOrder,
}: ChatSupportPanelProps) => {
  const t = useTranslations();

  return (
    <Box
      sx={{
        display: 'flex',
        flexDirection: 'column',
        height: '100%',
        minHeight: 0,
        backgroundColor: '#fff',
        overflowY: 'auto',
        p: '16px',
        boxSizing: 'border-box',
      }}
    >
      {session && (
        <Box
          sx={{
            pb: '14px',
            mb: '14px',
            borderBottom: `1px solid ${hairline}`,
            minWidth: 0,
            flexShrink: 0,
          }}
        >
          <ChatOrdersList
            sessionId={session.id}
            title={t('myOrders')}
            orderHref={customerOrderHref}
            onAttachOrder={
              session.status !== 'CLOSED' ? onAttachOrder : undefined
            }
          />
        </Box>
      )}

      <Box sx={{ minWidth: 0, flexShrink: 0 }}>
        <Typography
          component="h3"
          sx={{
            fontSize: '13px',
            fontWeight: 600,
            color: chatMeta,
            mb: '10px',
          }}
        >
          {t('supportPhoneLabel')}
        </Typography>

        <Box sx={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
          {SUPPORT_PHONES.map((phone) => (
            <Box
              key={phone.dial}
              component="a"
              href={`tel:${phone.dial}`}
              sx={{
                display: 'flex',
                flexDirection: 'column',
                gap: '2px',
                textDecoration: 'none',
                color: ink,
                minWidth: 0,
                '&:hover': {
                  color: navy,
                  textDecoration: 'underline',
                },
              }}
            >
              <Typography
                component="span"
                sx={{ fontSize: '12px', color: chatMeta, lineHeight: 1.35 }}
              >
                {t(phone.labelKey)}
              </Typography>
              <Typography
                component="span"
                sx={{
                  fontSize: '14px',
                  fontWeight: 500,
                  color: 'inherit',
                  lineHeight: 1.4,
                }}
              >
                {phone.display}
              </Typography>
            </Box>
          ))}
        </Box>

        <Typography
          sx={{
            fontSize: '12px',
            color: chatMeta,
            mt: '12px',
            lineHeight: 1.4,
          }}
        >
          {`${t('supportHoursDays')} ${t('supportHoursTime')}`}
        </Typography>
      </Box>
    </Box>
  );
};

export default ChatSupportPanel;
