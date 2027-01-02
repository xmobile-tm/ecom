import CustomerNotes from '@/pages/components/chat/CustomerNotes';
import ChatOrdersList from '@/pages/components/chat/ChatOrdersList';
import type { ChatOrderRef, ChatSession } from '@/pages/lib/types';
import { chatMeta, hairline, ink, navy } from '@/styles/theme';
import { Box, IconButton, Typography } from '@mui/material';
import { X } from 'lucide-react';
import { useTranslations } from 'next-intl';

export interface ChatCustomerPanelProps {
  session: ChatSession;
  onAttachOrder?: (order: ChatOrderRef) => void;
  onClose?: () => void;
}

const adminOrderHref = (order: ChatOrderRef) => `/admin/orders/${order.id}`;

const ChatCustomerPanel = ({
  session,
  onAttachOrder,
  onClose,
}: ChatCustomerPanelProps) => {
  const t = useTranslations();

  const customer = session.users?.find((u) => u.grade === 'FREE');
  const displayName = customer?.name?.trim() || t('chatGuest');
  const email = customer?.email?.trim() || '';
  const phone = customer?.phoneNumber?.trim() || '';
  const attachOrder = session.status !== 'CLOSED' ? onAttachOrder : undefined;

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
      <Box
        sx={{
          pb: '14px',
          mb: '14px',
          borderBottom: `1px solid ${hairline}`,
          minWidth: 0,
        }}
      >
        <Box
          sx={{
            display: 'flex',
            alignItems: 'flex-start',
            justifyContent: 'space-between',
            gap: '8px',
            minWidth: 0,
          }}
        >
          <Typography
            sx={{
              fontSize: '15px',
              fontWeight: 600,
              color: ink,
              lineHeight: 1.35,
              minWidth: 0,
              overflowWrap: 'anywhere',
            }}
          >
            {displayName}
          </Typography>
          {onClose && (
            <IconButton
              aria-label={t('close')}
              onClick={onClose}
              size="small"
              sx={{ color: chatMeta, flexShrink: 0, mt: '-4px', mr: '-4px' }}
            >
              <X size={18} aria-hidden="true" />
            </IconButton>
          )}
        </Box>

        {(email || phone) && (
          <Box
            sx={{
              display: 'flex',
              flexDirection: 'column',
              gap: '4px',
              mt: '6px',
              minWidth: 0,
            }}
          >
            {email && (
              <Box
                component="a"
                href={`mailto:${email}`}
                sx={{
                  fontSize: '13px',
                  color: chatMeta,
                  textDecoration: 'none',
                  lineHeight: 1.4,
                  minWidth: 0,
                  overflowWrap: 'anywhere',
                  '&:hover': { color: navy, textDecoration: 'underline' },
                }}
              >
                {email}
              </Box>
            )}
            {phone && (
              <Box
                component="a"
                href={`tel:${phone}`}
                sx={{
                  fontSize: '13px',
                  color: chatMeta,
                  textDecoration: 'none',
                  lineHeight: 1.4,
                  minWidth: 0,
                  overflowWrap: 'anywhere',
                  '&:hover': { color: navy, textDecoration: 'underline' },
                }}
              >
                {phone}
              </Box>
            )}
          </Box>
        )}
      </Box>

      {customer && <CustomerNotes key={customer.id} customerId={customer.id} />}

      <ChatOrdersList
        sessionId={session.id}
        title={t('chatOrdersTab')}
        orderHref={adminOrderHref}
        onAttachOrder={attachOrder}
      />
    </Box>
  );
};

export default ChatCustomerPanel;
