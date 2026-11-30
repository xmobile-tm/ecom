import { verifyToken } from '@/pages/api/utils/authMiddleware';
import { REFRESH_SECRET } from '@/pages/api/utils/tokenUtils';
import Layout from '@/pages/components/Layout';
import { formatActivityTime } from '@/pages/lib/adminActivity';
import {
  appBarHeight,
  AUTH_REFRESH_COOKIE_NAME,
  mobileAppBarHeight,
} from '@/pages/lib/constants';
import { useFetchWithCreds } from '@/pages/lib/fetch';
import { useUserContext } from '@/pages/lib/UserContext';
import { colors, fontClassName } from '@/styles/theme';
import SmartToyIcon from '@mui/icons-material/SmartToy';
import {
  Alert,
  Box,
  Button,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  Divider,
  Paper,
  Snackbar,
  Typography,
  useMediaQuery,
  useTheme,
} from '@mui/material';
import { UserRole } from '@prisma/client';
import { GetServerSideProps } from 'next';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/router';
import { useCallback, useEffect, useRef, useState } from 'react';

/** One row of `GET /api/mcp/grants` (`listActiveGrants`), dates as JSON strings. */
type Grant = {
  id: string;
  clientName: string | null;
  clientHost: string | null;
  userId: string;
  userName: string;
  createdAt: string;
  lastUsedAt: string | null;
  active: boolean;
  inactiveReason: 'client_removed' | 'user_not_staff' | null;
};

type Pending = { kind: 'one'; grant: Grant } | { kind: 'all' } | null;

const isStaffGrade = (grade: unknown) =>
  grade === UserRole.ADMIN || grade === UserRole.SUPERUSER;

export const getServerSideProps: GetServerSideProps = async (ctx) => {
  const home = {
    redirect: { destination: `/${ctx.locale || 'ru'}/`, permanent: false },
  };
  const refreshToken = ctx.req.cookies[AUTH_REFRESH_COOKIE_NAME];
  if (!refreshToken) return home;
  try {
    const decoded = await verifyToken(refreshToken, REFRESH_SECRET);
    if (!isStaffGrade(decoded.grade)) return home;
  } catch {
    return home;
  }
  return {
    props: {
      messages: (await import(`../../i18n/${ctx.locale}.json`)).default,
    },
  };
};

/**
 * AI apps connected to the MCP server (`/api/mcp`). A superuser sees and
 * disconnects everyone's; an admin only their own (the API scopes it).
 */
export default function AiAppsAdminPage() {
  const router = useRouter();
  const theme = useTheme();
  const isMdUp = useMediaQuery(theme.breakpoints.up('md'));
  const t = useTranslations();
  const { user, accessToken, isLoading: isUserLoading } = useUserContext();
  const fetchWithCreds = useFetchWithCreds();

  const [grants, setGrants] = useState<Grant[] | null>(null);
  const [serverOff, setServerOff] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [pending, setPending] = useState<Pending>(null);
  const [busy, setBusy] = useState(false);
  const [snackbar, setSnackbar] = useState<{
    message: string;
    severity: 'success' | 'error';
  } | null>(null);
  const loaded = useRef(false);

  const isAuthorized = user != null && isStaffGrade(user.grade);
  const seesEveryone = user?.grade === UserRole.SUPERUSER;

  const load = useCallback(
    async (token: string) => {
      try {
        const response = await fetchWithCreds<Grant[]>({
          accessToken: token,
          path: '/api/mcp/grants',
          method: 'GET',
        });
        if (!response.success || !Array.isArray(response.data)) {
          setLoadFailed(true);
          return;
        }
        setGrants(response.data);
        setServerOff(response.message === 'disabled');
        setLoadFailed(false);
      } catch {
        setLoadFailed(true);
      }
    },
    [fetchWithCreds],
  );

  useEffect(() => {
    if (!isUserLoading && !isAuthorized) router.push('/');
  }, [isUserLoading, isAuthorized, router]);

  // Once: a silent token refresh changes `accessToken`, which is no reason to
  // load again.
  useEffect(() => {
    if (!isAuthorized || accessToken == null || loaded.current) return;
    loaded.current = true;
    load(accessToken);
  }, [isAuthorized, accessToken, load]);

  if (isUserLoading || !isAuthorized) return null;

  const clientLabel = (grant: Grant) =>
    grant.clientName ?? t('aiAppsUnknownClient');

  const disconnect = async () => {
    if (pending == null || accessToken == null) return;
    setBusy(true);
    const query =
      pending.kind === 'all'
        ? 'all=true'
        : `grantId=${encodeURIComponent(pending.grant.id)}`;
    try {
      const response = await fetchWithCreds({
        accessToken,
        path: `/api/mcp/grants?${query}`,
        method: 'DELETE',
      });
      setSnackbar(
        response.success
          ? { message: t('aiAppsDisconnected'), severity: 'success' }
          : { message: t('serverError'), severity: 'error' },
      );
    } catch {
      setSnackbar({ message: t('serverError'), severity: 'error' });
    }
    setPending(null);
    setBusy(false);
    // Whatever happened, show what is connected now.
    await load(accessToken);
  };

  const textSize = isMdUp ? 14 : 13;
  let content: JSX.Element;
  if (grants == null && !loadFailed) {
    content = <CircularProgress sx={{ alignSelf: 'center', my: 4 }} />;
  } else if (grants == null) {
    content = <Alert severity="error">{t('serverError')}</Alert>;
  } else if (grants.length === 0) {
    content = (
      <Typography color="text.secondary" fontSize={textSize}>
        {t('aiAppsEmpty')}
      </Typography>
    );
  } else {
    content = (
      <Box className="flex flex-col gap-3">
        {grants.map((grant) => (
          <Paper
            key={grant.id}
            variant="outlined"
            sx={{ p: 2, borderRadius: 2 }}
            className="flex flex-col gap-2 md:flex-row md:items-center md:justify-between"
          >
            <Box className="flex flex-col gap-0.5 min-w-0">
              <Typography
                fontWeight={600}
                fontSize={isMdUp ? 16 : 15}
                className={fontClassName.className}
              >
                {clientLabel(grant)}
                {grant.clientHost != null && (
                  <Typography
                    component="span"
                    color="text.secondary"
                    fontSize={textSize}
                    sx={{ ml: 1 }}
                  >
                    {grant.clientHost}
                  </Typography>
                )}
              </Typography>
              {seesEveryone && (
                <Typography fontSize={textSize}>
                  {t('aiAppsBy', { name: grant.userName })}
                </Typography>
              )}
              <Typography color="text.secondary" fontSize={textSize}>
                {t('aiAppsConnected', {
                  date: formatActivityTime(grant.createdAt),
                })}
                {' · '}
                {grant.lastUsedAt != null
                  ? t('aiAppsLastUsed', {
                      date: formatActivityTime(grant.lastUsedAt),
                    })
                  : t('aiAppsNeverUsed')}
              </Typography>
              {!grant.active && (
                <Typography color="error" fontSize={textSize}>
                  {t(
                    grant.inactiveReason === 'client_removed'
                      ? 'aiAppsInactiveClient'
                      : 'aiAppsInactiveUser',
                  )}
                </Typography>
              )}
            </Box>
            <Button
              variant="outlined"
              color="error"
              disabled={busy}
              onClick={() => setPending({ kind: 'one', grant })}
              sx={{ textTransform: 'none', flexShrink: 0, alignSelf: 'start' }}
            >
              {t('aiAppsDisconnect')}
            </Button>
          </Paper>
        ))}
      </Box>
    );
  }

  return (
    <Layout handleHeaderBackButton={() => router.push('/user')}>
      <Box
        sx={{
          mt: isMdUp
            ? `${appBarHeight * 1.25}px`
            : `${mobileAppBarHeight * 1.25}px`,
          px: isMdUp ? 4 : 2,
          mb: 4,
        }}
        className="flex flex-col gap-4 w-full max-w-[880px]"
      >
        <Box className="flex flex-row items-center justify-between gap-2">
          <Box className="flex flex-row items-center gap-2">
            <SmartToyIcon
              sx={{ fontSize: isMdUp ? 28 : 24, color: colors.main }}
            />
            <Typography
              component="h1"
              fontWeight={700}
              fontSize={isMdUp ? 22 : 18}
              className={fontClassName.className}
            >
              {t('aiApps')}
            </Typography>
          </Box>
          {grants != null && grants.length > 1 && (
            <Button
              color="error"
              disabled={busy}
              onClick={() => setPending({ kind: 'all' })}
              sx={{ textTransform: 'none' }}
            >
              {t('aiAppsDisconnectAll')}
            </Button>
          )}
        </Box>

        <Typography color="text.secondary" fontSize={textSize}>
          {t(seesEveryone ? 'aiAppsIntroAll' : 'aiAppsIntroOwn')}
        </Typography>
        {serverOff && <Alert severity="warning">{t('aiAppsServerOff')}</Alert>}

        <Divider />
        {content}
      </Box>

      <Dialog open={pending != null} onClose={() => !busy && setPending(null)}>
        <DialogContent>
          <Typography>
            {pending?.kind === 'one'
              ? t('aiAppsDisconnectConfirm', {
                  client: clientLabel(pending.grant),
                })
              : t('aiAppsDisconnectAllConfirm')}
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button
            disabled={busy}
            onClick={() => setPending(null)}
            sx={{ textTransform: 'none' }}
          >
            {t('cancel')}
          </Button>
          <Button
            variant="contained"
            color="error"
            disabled={busy}
            onClick={disconnect}
            sx={{ textTransform: 'none' }}
            startIcon={
              busy ? <CircularProgress size={16} color="inherit" /> : null
            }
          >
            {t(
              pending?.kind === 'all'
                ? 'aiAppsDisconnectAll'
                : 'aiAppsDisconnect',
            )}
          </Button>
        </DialogActions>
      </Dialog>

      <Snackbar
        open={snackbar != null}
        autoHideDuration={4000}
        onClose={(_, reason) => {
          if (reason !== 'clickaway') setSnackbar(null);
        }}
      >
        <Alert
          onClose={() => setSnackbar(null)}
          severity={snackbar?.severity ?? 'success'}
          variant="filled"
          sx={{ width: '100%' }}
        >
          {snackbar?.message}
        </Alert>
      </Snackbar>
    </Layout>
  );
}
