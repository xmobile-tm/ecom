import {
  activitySentence,
  formatActivityTime,
  suggestionReply,
  type ActivityRow,
  type Translate,
} from '@/pages/lib/adminActivity';
import { useFetchWithCreds } from '@/pages/lib/fetch';
import { useUserContext } from '@/pages/lib/UserContext';
import { fontClassName, hairline, muted, navy } from '@/styles/theme';
import { Box, Skeleton, Typography } from '@mui/material';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';

const ACTIVITY_LIMIT = 6;

type Feed = { items: ActivityRow[] };

/**
 * Latest admin actions, as on the activity page. That page and its API are
 * superuser-only, so the caller renders this block for a superuser only.
 */
export default function RecentActivity() {
  const t = useTranslations();
  const translate = t as unknown as Translate;
  const { accessToken } = useUserContext();
  const fetchWithCreds = useFetchWithCreds();
  const [items, setItems] = useState<ActivityRow[] | null>(null);
  const [failed, setFailed] = useState(false);
  const tokenRef = useRef(accessToken);
  tokenRef.current = accessToken;
  const hasToken = Boolean(accessToken);

  const sentenceOf = (row: ActivityRow): string => {
    const reply = suggestionReply(row, translate);
    return reply
      ? `${t(reply.verbKey)} ${reply.suggestedBy} ${t('activitySuggested')} ${reply.sentence}`
      : activitySentence(row, translate);
  };

  useEffect(() => {
    if (!hasToken) return;
    let cancelled = false;
    fetchWithCreds<Feed>({
      accessToken: tokenRef.current ?? '',
      path: `/api/admin/activity/feed?limit=${ACTIVITY_LIMIT}`,
      method: 'GET',
    })
      .then((res) => {
        if (cancelled) return;
        if (res.success && res.data) setItems(res.data.items);
        else setFailed(true);
      })
      .catch(() => !cancelled && setFailed(true));
    // eslint-disable-next-line consistent-return
    return () => {
      cancelled = true;
    };
  }, [hasToken, fetchWithCreds]);

  return (
    <Box
      data-testid="overview-activity"
      sx={{
        backgroundColor: '#fff',
        border: `1px solid ${hairline}`,
        borderRadius: 3,
        p: 2,
        minWidth: 0,
      }}
    >
      <Box
        className="flex items-center justify-between gap-2"
        sx={{ mb: 1.5, minHeight: 40 }}
      >
        <Typography
          className={fontClassName.className}
          fontWeight={600}
          fontSize={16}
        >
          {t('adminOverviewActivity')}
        </Typography>
        <Link
          href="/admin/activity"
          className={fontClassName.className}
          style={{ color: navy, fontWeight: 600, whiteSpace: 'nowrap' }}
        >
          {t('viewAll')} →
        </Link>
      </Box>
      {items === null && !failed && <Skeleton variant="rounded" height={120} />}
      {failed && (
        <Typography
          className={fontClassName.className}
          sx={{ color: muted, fontSize: 14 }}
        >
          {t('adminOverviewLoadError')}
        </Typography>
      )}
      {items?.length === 0 && (
        <Typography
          className={fontClassName.className}
          sx={{ color: muted, fontSize: 14 }}
        >
          {t('adminOverviewActivityEmpty')}
        </Typography>
      )}
      {items && items.length > 0 && (
        <Box component="ul" sx={{ listStyle: 'none', m: 0, p: 0 }}>
          {items.map((row) => (
            <Box
              component="li"
              key={row.id}
              data-testid="overview-activity-row"
              sx={{
                display: 'flex',
                flexDirection: { xs: 'column', sm: 'row' },
                gap: { xs: 0.25, sm: 1.5 },
                py: 1.1,
                borderBottom: `1px solid ${hairline}`,
                '&:last-child': { borderBottom: 0 },
              }}
            >
              <Typography
                className={fontClassName.className}
                data-testid="overview-activity-author"
                sx={{ fontSize: 14, fontWeight: 600, flexShrink: 0 }}
              >
                {row.userName}
              </Typography>
              <Typography
                className={fontClassName.className}
                sx={{ fontSize: 14, minWidth: 0, flex: 1 }}
              >
                {sentenceOf(row)}
              </Typography>
              <Typography
                className={fontClassName.className}
                sx={{ color: muted, fontSize: 13, flexShrink: 0 }}
              >
                {formatActivityTime(row.createdAt)}
              </Typography>
            </Box>
          ))}
        </Box>
      )}
    </Box>
  );
}
