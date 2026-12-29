import { isHelperGrade, isSuperuserGrade } from '@/lib/roles';
import AdminLayout from '@/pages/components/admin/AdminLayout';
import { adminServerSideProps } from '@/pages/components/admin/adminServerSideProps';
import {
  ActivityRow,
  HeatmapDay,
  StaffMember,
  StaffPresence,
} from '@/pages/lib/adminActivity';
import { useFetchWithCreds } from '@/pages/lib/fetch';
import { useUserContext } from '@/pages/lib/UserContext';
import { fontClassName } from '@/styles/theme';
import {
  Alert,
  Box,
  CircularProgress,
  Divider,
  Tab,
  Tabs,
  Typography,
} from '@mui/material';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/router';
import { useCallback, useEffect, useRef, useState } from 'react';
import ActivityFeed, {
  ActivityFilters,
  isDateRangeInvalid,
} from './ActivityFeed';
import ActivityHeatmap from './ActivityHeatmap';
import RolesPanel from './RolesPanel';
import StaffCards from './StaffCards';

const STAFF_REFRESH_MS = 30_000;

type FeedPage = { items: ActivityRow[]; nextCursor: string | null };
type Heatmap = { from: string; to: string; days: HeatmapDay[] };
type LoadErrors = { staff: boolean; feed: boolean; heatmap: boolean };
type PageTab = 'feed' | 'roles';

export const getServerSideProps = adminServerSideProps(true);

const toQuery = (filters: ActivityFilters, cursor?: string) => {
  const params = new URLSearchParams();
  Object.entries({ ...filters, cursor }).forEach(([key, value]) => {
    if (value) params.set(key, value);
  });
  const query = params.toString();
  return query ? `?${query}` : '';
};

export default function AdminActivityPage() {
  const router = useRouter();
  const t = useTranslations();
  const { user, accessToken, isLoading: isUserLoading } = useUserContext();
  const fetchWithCreds = useFetchWithCreds();

  const [tab, setTab] = useState<PageTab>('feed');
  const [staff, setStaff] = useState<StaffMember[]>([]);
  const [filters, setFilters] = useState<ActivityFilters>({});
  const [feed, setFeed] = useState<FeedPage>({ items: [], nextCursor: null });
  const [feedLoading, setFeedLoading] = useState(true);
  const [heatmap, setHeatmap] = useState<Heatmap | undefined>();
  const [heatmapLoading, setHeatmapLoading] = useState(false);
  const [errors, setErrors] = useState<LoadErrors>({
    staff: false,
    feed: false,
    heatmap: false,
  });

  const isAuthorized = isSuperuserGrade(user?.grade);

  // Loaders read the token through a ref. fetchWithCreds stores a silently
  // refreshed token, and depending on the value itself would re-run the feed
  // load from page one, throwing away every page fetched with "show more".
  const accessTokenRef = useRef(accessToken);
  accessTokenRef.current = accessToken;
  const hasToken = Boolean(accessToken);

  const setError = useCallback((key: keyof LoadErrors, value: boolean) => {
    setErrors((previous) =>
      previous[key] === value ? previous : { ...previous, [key]: value },
    );
  }, []);

  useEffect(() => {
    if (!isUserLoading && !isAuthorized) router.push('/');
  }, [isUserLoading, isAuthorized, router]);

  const loadStaff = useCallback(async () => {
    const token = accessTokenRef.current;
    if (!token) return;
    try {
      const response = await fetchWithCreds<StaffMember[]>({
        accessToken: token,
        path: '/api/admin/activity/staff',
        method: 'GET',
      });
      if (response.success && response.data) {
        setStaff(response.data);
        setError('staff', false);
      } else {
        setError('staff', true);
      }
    } catch {
      setError('staff', true);
    }
  }, [fetchWithCreds, setError]);

  const refreshPresence = useCallback(async () => {
    const token = accessTokenRef.current;
    if (!token) return;
    try {
      const response = await fetchWithCreds<StaffPresence[]>({
        accessToken: token,
        path: '/api/admin/activity/staff?presence=1',
        method: 'GET',
      });
      if (!response.success || !response.data) return;
      const byId = new Map(response.data.map((entry) => [entry.id, entry]));
      setStaff((previous) =>
        previous.map((member) => {
          const entry = byId.get(member.id);
          return entry
            ? { ...member, lastSeenAt: entry.lastSeenAt, online: entry.online }
            : member;
        }),
      );
    } catch {
      // Presence is a nicety; the next tick tries again.
    }
  }, [fetchWithCreds]);

  // The totals on the cards are whole-history aggregates, so they load once and
  // again when the tab comes back. Only presence is polled, and not while the
  // tab is hidden.
  useEffect(() => {
    if (!isAuthorized || !hasToken) return undefined;
    loadStaff();
    const timer = setInterval(() => {
      if (!document.hidden) refreshPresence();
    }, STAFF_REFRESH_MS);
    const onVisible = () => {
      if (!document.hidden) loadStaff();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [isAuthorized, hasToken, loadStaff, refreshPresence]);

  const feedRequestId = useRef(0);

  const loadFeed = useCallback(
    async (cursor?: string) => {
      const token = accessTokenRef.current;
      if (!token) return;
      feedRequestId.current += 1;
      const requestId = feedRequestId.current;
      // The server refuses such a range; the date field says why instead.
      if (isDateRangeInvalid(filters)) {
        setFeed({ items: [], nextCursor: null });
        setError('feed', false);
        setFeedLoading(false);
        return;
      }
      setFeedLoading(true);
      try {
        const response = await fetchWithCreds<FeedPage>({
          accessToken: token,
          path: `/api/admin/activity/feed${toQuery(filters, cursor)}`,
          method: 'GET',
        });
        if (requestId !== feedRequestId.current) return;
        if (response.success && response.data) {
          const page = response.data;
          setFeed((previous) => ({
            items: cursor ? [...previous.items, ...page.items] : page.items,
            nextCursor: page.nextCursor,
          }));
          setError('feed', false);
        } else {
          setError('feed', true);
        }
      } catch {
        if (requestId === feedRequestId.current) setError('feed', true);
      } finally {
        if (requestId === feedRequestId.current) setFeedLoading(false);
      }
    },
    [fetchWithCreds, filters, setError],
  );

  useEffect(() => {
    if (isAuthorized && hasToken) loadFeed();
  }, [isAuthorized, hasToken, loadFeed]);

  useEffect(() => {
    setHeatmap(undefined);
    const token = accessTokenRef.current;
    if (!isAuthorized || !token || !filters.userId) {
      setHeatmapLoading(false);
      setError('heatmap', false);
      return undefined;
    }
    let cancelled = false;
    setHeatmapLoading(true);
    fetchWithCreds<Heatmap>({
      accessToken: token,
      path: `/api/admin/activity/heatmap?userId=${encodeURIComponent(filters.userId)}`,
      method: 'GET',
    })
      .then((response) => {
        if (cancelled) return;
        if (response.success && response.data) {
          setHeatmap(response.data);
          setError('heatmap', false);
        } else {
          setError('heatmap', true);
        }
      })
      .catch(() => {
        if (!cancelled) setError('heatmap', true);
      })
      .finally(() => {
        if (!cancelled) setHeatmapLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isAuthorized, hasToken, filters.userId, fetchWithCreds, setError]);

  if (isUserLoading || !isAuthorized) return null;

  const selected = staff.find((member) => member.id === filters.userId);
  const selectedDay =
    filters.from && filters.from === filters.to ? filters.from : undefined;

  return (
    <AdminLayout titleKey="adminActivity">
      <Box
        sx={{
          pb: 6,
        }}
        className="flex flex-col gap-6 w-full"
      >
        <Tabs
          value={tab}
          onChange={(_event, value: PageTab) => setTab(value)}
          sx={{ borderBottom: 1, borderColor: 'divider', minHeight: 0 }}
        >
          <Tab
            value="feed"
            label={t('activityTabActivity')}
            sx={{ textTransform: 'none' }}
          />
          <Tab
            value="roles"
            label={t('activityTabRoles')}
            sx={{ textTransform: 'none' }}
          />
        </Tabs>

        {tab === 'roles' && hasToken && (
          <RolesPanel onRoleChanged={loadStaff} />
        )}

        {tab === 'feed' && (errors.staff || errors.feed || errors.heatmap) && (
          <Alert severity="error">{t('activityLoadError')}</Alert>
        )}

        {tab === 'feed' && (
          <>
            <Box className="flex flex-col gap-3">
              <Typography fontWeight={600} className={fontClassName.className}>
                {t('activityStaff')}
              </Typography>
              {staff.length === 0 ? (
                <Typography color="text.secondary">
                  {t('activityNoStaff')}
                </Typography>
              ) : (
                <StaffCards
                  staff={staff}
                  selectedId={filters.userId}
                  onSelect={(userId) =>
                    setFilters({
                      ...filters,
                      userId,
                      from: undefined,
                      to: undefined,
                    })
                  }
                />
              )}
            </Box>

            {selected && heatmap && (
              <>
                <Divider />
                <ActivityHeatmap
                  name={selected.name}
                  from={heatmap.from}
                  to={heatmap.to}
                  days={heatmap.days}
                  selectedDay={selectedDay}
                  isHelper={isHelperGrade(selected.grade)}
                  onSelectDay={(day) =>
                    setFilters({ ...filters, from: day, to: day })
                  }
                />
              </>
            )}
            {filters.userId && heatmapLoading && (
              <Box className="flex flex-row justify-center">
                <CircularProgress size={24} />
              </Box>
            )}

            <Divider />

            <Box className="flex flex-col gap-3">
              <Typography fontWeight={600} className={fontClassName.className}>
                {t('activityFeed')}
              </Typography>
              <ActivityFeed
                staff={staff}
                filters={filters}
                onFiltersChange={setFilters}
                items={feed.items}
                loading={feedLoading}
                hasMore={feed.nextCursor != null}
                onLoadMore={() => feed.nextCursor && loadFeed(feed.nextCursor)}
              />
            </Box>
          </>
        )}
      </Box>
    </AdminLayout>
  );
}
