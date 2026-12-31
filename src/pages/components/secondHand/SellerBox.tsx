import { canViewAdminPanel } from '@/lib/roles';
import type { SecondHandItem } from '@/lib/secondHand/types';
import { SUPPORT_PHONES } from '@/pages/lib/constants';
import { useOpenChat } from '@/pages/lib/hooks/useOpenChat';
import { setPendingChatText } from '@/pages/lib/pendingChatText';
import { useUserContext } from '@/pages/lib/UserContext';
import { secondHandClasses } from '@/styles/classMaps/secondHand';
import { fontClassName } from '@/styles/theme';
import { Box, Typography } from '@mui/material';
import {
  AlertTriangle,
  Flag,
  MapPin,
  MessageCircle,
  Phone,
  ShieldCheck,
  Store,
  User,
} from 'lucide-react';
import { useTranslations } from 'next-intl';

interface SellerBoxProps {
  item: SecondHandItem;
  title: string;
}

export default function SellerBox({ item, title }: SellerBoxProps) {
  const t = useTranslations();
  const { user } = useUserContext();
  const openChat = useOpenChat();
  const classes = secondHandClasses.sellerBox;

  const hideChatActions = canViewAdminPanel(user?.grade);

  const openChatWithKey = (
    messageKey: 'secondHandAskText' | 'secondHandReportText',
  ) => {
    if (user?.id) {
      const path = `/second-hand/${item.slug}`;
      const url =
        typeof window !== 'undefined'
          ? `${window.location.origin}${path}`
          : path;
      setPendingChatText(t(messageKey, { title, url }), user.id);
    }
    openChat();
  };

  if (item.isSold) {
    return (
      <Box className={classes.card}>
        <Box
          className={`${fontClassName.className} ${classes.badgeBase} ${classes.badgeSold}`}
        >
          {t('secondHandSold')}
        </Box>
        <Typography
          className={`${fontClassName.className} ${classes.soldText}`}
        >
          {t('secondHandSoldText')}
        </Typography>
      </Box>
    );
  }

  if (item.seller === 'PRIVATE') {
    const dialNumber = item.sellerPhone
      ? item.sellerPhone.replace(/\s+/g, '')
      : null;

    return (
      <Box className={classes.card}>
        <Box
          className={`${fontClassName.className} ${classes.badgeBase} ${classes.badgePrivate}`}
        >
          {t('secondHandPrivateSeller')}
        </Box>

        {(item.sellerName || item.sellerCity) && (
          <Box className={classes.sellerMeta}>
            {item.sellerName && (
              <Box className={`${fontClassName.className} ${classes.metaRow}`}>
                <User className={classes.metaIcon} />
                <span>{item.sellerName}</span>
              </Box>
            )}
            {item.sellerCity && (
              <Box
                className={`${fontClassName.className} ${classes.metaSubRow}`}
              >
                <MapPin className={classes.metaIcon} />
                <span>{item.sellerCity}</span>
              </Box>
            )}
          </Box>
        )}

        <Box role="alert" className={classes.warningBox}>
          <AlertTriangle className={classes.warningIcon} />
          <Box className={classes.warningContent}>
            <Typography
              className={`${fontClassName.className} ${classes.warningTitle}`}
            >
              {t('secondHandNotXmobileTitle')}
            </Typography>
            <Typography
              className={`${fontClassName.className} ${classes.warningBody}`}
            >
              {t('secondHandNotXmobileBody')}
            </Typography>
          </Box>
        </Box>

        <Box className={classes.actions}>
          {dialNumber && (
            <a
              href={`tel:${dialNumber}`}
              className={`${fontClassName.className} ${classes.callButton}`}
            >
              <span className={classes.callButtonRow}>
                <Phone className={classes.actionIcon} />
                <span>{t('secondHandCallSeller')}</span>
              </span>
              <span className={classes.callPhone}>{item.sellerPhone}</span>
            </a>
          )}

          {!hideChatActions && (
            <button
              type="button"
              onClick={() => openChatWithKey('secondHandReportText')}
              className={`${fontClassName.className} ${classes.reportButton}`}
            >
              <Flag className={classes.actionIcon} />
              <span>{t('secondHandReport')}</span>
            </button>
          )}
        </Box>
      </Box>
    );
  }

  const mainPhone = SUPPORT_PHONES[0];

  return (
    <Box className={classes.card}>
      <Box
        className={`${fontClassName.className} ${classes.badgeBase} ${classes.badgeXmobile}`}
      >
        <Store className={classes.actionIcon} />
        <span>{t('secondHandSoldByXmobile')}</span>
      </Box>

      {item.warrantyDays != null && item.warrantyDays > 0 && (
        <Box className={`${fontClassName.className} ${classes.warrantyRow}`}>
          <ShieldCheck className={classes.warrantyIcon} />
          <span>{t('secondHandWarranty', { days: item.warrantyDays })}</span>
        </Box>
      )}

      <Box className={classes.actions}>
        <a
          href={`tel:${mainPhone.dial}`}
          className={`${fontClassName.className} ${classes.callButton}`}
        >
          <span className={classes.callButtonRow}>
            <Phone className={classes.actionIcon} />
            <span>{t('secondHandCallXmobile')}</span>
          </span>
          <span className={classes.callPhone}>{mainPhone.display}</span>
        </a>

        {!hideChatActions && (
          <button
            type="button"
            onClick={() => openChatWithKey('secondHandAskText')}
            className={`${fontClassName.className} ${classes.chatButton}`}
          >
            <MessageCircle className={classes.actionIcon} />
            <span>{t('secondHandChat')}</span>
          </button>
        )}
      </Box>
    </Box>
  );
}
