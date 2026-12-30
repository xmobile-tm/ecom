import { useFetchWithCreds } from '@/pages/lib/fetch';
import { setPendingChatOrder } from '@/pages/lib/pendingChatOrder';
import type { ChatOrderRef, ChatSession } from '@/pages/lib/types';
import { useUserContext } from '@/pages/lib/UserContext';
import { colors, navy } from '@/styles/theme';
import { Button } from '@mui/material';
import { MessageCircle, Phone } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/router';
import { useRef, useState } from 'react';

export interface OrderContactButtonProps {
  order: {
    id: string;
    userId: string | null;
    deliveryPhone: string;
    user?: object | null;
  };
  onError?: () => void;
}

function sanitizeTel(phone: string): string {
  const trimmed = phone.trim();
  const hasLeadingPlus = trimmed.startsWith('+');
  const digits = trimmed.replace(/\D/g, '');
  if (!digits) return '';
  return hasLeadingPlus ? `+${digits}` : digits;
}

const buttonSx = {
  textTransform: 'none',
  backgroundColor: navy,
  '&:hover': { backgroundColor: colors.buttonHoverBg },
} as const;

export default function OrderContactButton({
  order,
  onError,
}: OrderContactButtonProps) {
  const t = useTranslations();
  const router = useRouter();
  const { accessToken } = useUserContext();
  const fetchWithCreds = useFetchWithCreds();
  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);

  const hasAccount = Boolean(order.userId && order.user);

  const handleMessageClick = async () => {
    if (submittingRef.current) return;
    submittingRef.current = true;
    setSubmitting(true);
    try {
      const res = await fetchWithCreds<{
        session: ChatSession;
        order: ChatOrderRef;
      }>({
        accessToken,
        path: '/api/chat/session',
        method: 'POST',
        body: { orderId: order.id },
      });
      if (res.success && res.data?.session && res.data?.order) {
        setPendingChatOrder(res.data.session.id, res.data.order);
        await router.push(`/admin/chat?session=${res.data.session.id}`);
      } else {
        onError?.();
      }
    } catch {
      onError?.();
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  if (hasAccount) {
    return (
      <Button
        variant="contained"
        disabled={submitting}
        startIcon={<MessageCircle size={18} aria-hidden="true" />}
        onClick={handleMessageClick}
        sx={buttonSx}
      >
        {t('chatMessageCustomer')}
      </Button>
    );
  }

  const tel = sanitizeTel(order.deliveryPhone ?? '');
  if (!tel) {
    return null;
  }

  return (
    <Button
      component="a"
      href={`tel:${tel}`}
      variant="contained"
      startIcon={<Phone size={18} aria-hidden="true" />}
      sx={buttonSx}
    >
      {t('chatCallCustomer')}
    </Button>
  );
}
