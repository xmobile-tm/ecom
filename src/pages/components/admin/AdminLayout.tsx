import {
  canViewAdminPanel,
  isHelperGrade,
  isSuperuserGrade,
} from '@/lib/roles';
import NotificationBadge from '@/pages/components/NotificationBadge';
import NotificationMenu from '@/pages/components/NotificationMenu';
import useAdminBadges from '@/pages/lib/hooks/useAdminBadges';
import { useUserContext } from '@/pages/lib/UserContext';
import { fontClassName, hairline, fill, muted, navy } from '@/styles/theme';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import LayoutDashboardIcon from '@mui/icons-material/DashboardOutlined';
import MenuIcon from '@mui/icons-material/Menu';
import VisibilityOutlinedIcon from '@mui/icons-material/VisibilityOutlined';
import {
  Avatar,
  Box,
  Collapse,
  Drawer,
  IconButton,
  List,
  ListItemButton,
  ListItemIcon,
  ListItemText,
  Typography,
  useMediaQuery,
  useTheme,
} from '@mui/material';
import { useTranslations } from 'next-intl';
import Head from 'next/head';
import Link from 'next/link';
import { useRouter } from 'next/router';
import { Fragment, ReactNode, useEffect, useState } from 'react';
import { AdminBadgesContext } from './AdminBadgesContext';
import AdminLanguageSelect from './AdminLanguageSelect';
import {
  AdminNavItem,
  isNavItemActive,
  isNavPathActive,
  visibleAdminNav,
} from './adminNav';
import HelperRefusalSnackbar from './HelperRefusalSnackbar';

const SIDEBAR_WIDTH = 264;
export const TOPBAR_HEIGHT = 64;

function CountBadge({ count, testId }: { count: number; testId: string }) {
  if (count <= 0) return null;
  return (
    <Box
      component="span"
      data-testid={testId}
      sx={{
        minWidth: 20,
        height: 20,
        px: 0.75,
        borderRadius: 10,
        fontSize: 11.5,
        fontWeight: 700,
        lineHeight: '20px',
        textAlign: 'center',
        color: '#fff',
        backgroundColor: '#e53935',
      }}
    >
      {count > 99 ? '99+' : count}
    </Box>
  );
}

interface AdminLayoutProps {
  /** i18n key of the page title. */
  titleKey: string;
  children?: ReactNode;
  /** For wide tables: drops the content width limit and most of the margins. */
  fullWidth?: boolean;
}

export default function AdminLayout({
  titleKey,
  children,
  fullWidth = false,
}: AdminLayoutProps) {
  const t = useTranslations();
  const router = useRouter();
  const theme = useTheme();
  const isMdUp = useMediaQuery(theme.breakpoints.up('md'));
  const { user, isLoading } = useUserContext();
  const [drawerOpen, setDrawerOpen] = useState(false);

  const isSuperuser = isSuperuserGrade(user?.grade);
  const isHelper = isHelperGrade(user?.grade);
  const canView = canViewAdminPanel(user?.grade);
  let roleKey = isHelper ? 'roleHelper' : 'roleAdmin';
  if (isSuperuser) roleKey = 'roleSuperuser';
  const badges = useAdminBadges();
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({});
  const [bellAnchor, setBellAnchor] = useState<null | HTMLElement>(null);

  // The server already blocks everyone else; this covers a session that ends
  // while the page is open.
  useEffect(() => {
    if (!isLoading && !canView) router.replace('/');
  }, [isLoading, canView, router]);

  useEffect(() => {
    setDrawerOpen(false);
  }, [router.pathname]);

  const isActive = (href: string) => isNavPathActive(href, router.pathname);
  // The pathname effect above misses a tap on the page you are already on.
  const closeDrawer = () => setDrawerOpen(false);
  // A parent with sub-pages never navigates: clicking only expands/collapses.
  // It starts open while the user is inside its section.
  const isExpanded = (item: AdminNavItem) =>
    openGroups[item.href] ?? isNavItemActive(item, router.pathname);
  const toggleGroup = (item: AdminNavItem) =>
    setOpenGroups((prev) => ({ ...prev, [item.href]: !isExpanded(item) }));

  const itemSx = (active: boolean) => ({
    borderRadius: 2,
    mb: 0.25,
    py: 1,
    color: active ? navy : 'inherit',
    '&.Mui-selected, &.Mui-selected:hover': {
      backgroundColor: 'rgba(32,22,110,0.08)',
      fontWeight: 600,
    },
  });

  const nav = (
    <Box
      component="nav"
      sx={{ px: 1.5, py: 2, overflowY: 'auto', height: '100%' }}
    >
      {visibleAdminNav(isSuperuser, isHelper).map((group) => (
        <Box key={group.titleKey} sx={{ mb: 2 }}>
          <Typography
            sx={{
              px: 1.5,
              pt: 1,
              pb: 0.75,
              fontSize: 11,
              fontWeight: 600,
              letterSpacing: 0.8,
              textTransform: 'uppercase',
              color: muted,
            }}
          >
            {t(group.titleKey)}
          </Typography>
          <List disablePadding>
            {group.items.map((item) => {
              const { href, labelKey, icon: Icon, badge } = item;
              const subItems = item.children;
              const active = isNavItemActive(item, router.pathname);
              const count = badge ? badges[badge] : 0;
              return (
                <Fragment key={href}>
                  <ListItemButton
                    {...(subItems
                      ? {
                          onClick: () => toggleGroup(item),
                          'aria-expanded': isExpanded(item),
                        }
                      : { component: Link, href, onClick: closeDrawer })}
                    selected={active}
                    sx={itemSx(active)}
                  >
                    <ListItemIcon
                      sx={{ minWidth: 36, color: active ? navy : muted }}
                    >
                      <Icon fontSize="small" />
                    </ListItemIcon>
                    <ListItemText
                      primary={t(labelKey)}
                      primaryTypographyProps={{
                        fontSize: 14.5,
                        fontWeight: active ? 600 : 500,
                      }}
                    />
                    {subItems && (
                      <ExpandMoreIcon
                        fontSize="small"
                        sx={{
                          mr: 0.5,
                          color: muted,
                          transition: 'transform 0.25s',
                          transform: isExpanded(item)
                            ? 'rotate(180deg)'
                            : 'none',
                        }}
                      />
                    )}
                    <CountBadge count={count} testId={`admin-badge-${badge}`} />
                  </ListItemButton>
                  {subItems && (
                    <Collapse in={isExpanded(item)} timeout={250} unmountOnExit>
                      <List disablePadding sx={{ pl: 4.5, mb: 0.5 }}>
                        {subItems.map((child) => {
                          const childActive = isActive(child.href);
                          return (
                            <ListItemButton
                              key={child.href}
                              component={Link}
                              href={child.href}
                              onClick={closeDrawer}
                              selected={childActive}
                              sx={{ ...itemSx(childActive), py: 0.5 }}
                            >
                              <ListItemText
                                primary={t(child.labelKey)}
                                primaryTypographyProps={{
                                  fontSize: 13.5,
                                  fontWeight: childActive ? 600 : 500,
                                }}
                              />
                              {child.badge && (
                                <CountBadge
                                  count={badges[child.badge]}
                                  testId={`admin-subbadge-${child.badge}`}
                                />
                              )}
                            </ListItemButton>
                          );
                        })}
                      </List>
                    </Collapse>
                  )}
                </Fragment>
              );
            })}
          </List>
        </Box>
      ))}
    </Box>
  );

  return (
    <Box
      className={fontClassName.className}
      sx={{ minHeight: '100vh', backgroundColor: fill }}
    >
      <Head>
        <title>{`${t(titleKey)} · ${t('adminPanel')}`}</title>
      </Head>

      {/* Top bar */}
      <Box
        component="header"
        sx={{
          position: 'fixed',
          top: 0,
          left: 0,
          right: 0,
          height: TOPBAR_HEIGHT,
          zIndex: theme.zIndex.appBar,
          display: 'flex',
          alignItems: 'center',
          gap: 1.5,
          px: { xs: 1, md: '2vw' },
          backgroundColor: '#fff',
          borderBottom: `1px solid ${hairline}`,
        }}
      >
        {!isMdUp && (
          <IconButton
            aria-label={t('adminOpenMenu')}
            onClick={() => setDrawerOpen(true)}
            sx={{ flexShrink: 0 }}
          >
            <MenuIcon />
          </IconButton>
        )}
        <Link
          href="/"
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            textDecoration: 'none',
            flexShrink: 0,
          }}
        >
          <Box
            component="img"
            src="/logo/xmobile-processed-logo.webp"
            alt="XMobile"
            sx={{
              height: { xs: 30, md: 38 },
              width: 'auto',
              minWidth: { xs: 70, md: 90 },
              flexShrink: 0,
              objectFit: 'contain',
              display: 'block',
            }}
          />
        </Link>
        <Typography
          component="h1"
          noWrap
          sx={{
            fontSize: { xs: 17, md: 22 },
            fontWeight: 700,
            minWidth: 0,
            flex: 1,
            pl: { xs: 0.5, md: 2 },
            ml: { md: 1 },
            borderLeft: { md: `1px solid ${hairline}` },
          }}
        >
          <Box component="span" sx={{ display: { xs: 'none', md: 'inline' } }}>
            {t(titleKey)}
          </Box>
        </Typography>

        {/* Phones: language switcher replaces the profile, left of Back to store. */}
        {!isMdUp && <AdminLanguageSelect />}
        {/* Back to the store: left of the language switcher on desktop. */}
        <Link
          href="/"
          aria-label={t('adminBackToStore')}
          title={t('adminBackToStore')}
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 6,
            color: navy,
            textDecoration: 'none',
            flexShrink: 0,
          }}
        >
          <LayoutDashboardIcon
            sx={{ fontSize: { xs: 24, md: 'clamp(24px,1.6vw,30px)' } }}
          />
          <Box
            component="span"
            sx={{
              display: { xs: 'none', md: 'inline' },
              fontSize: 'clamp(13px,0.86vw,16px)',
              fontWeight: 600,
            }}
          >
            {t('adminBackToStore')}
          </Box>
        </Link>

        {isMdUp && <AdminLanguageSelect />}
        <NotificationBadge
          onClick={(e: React.MouseEvent<HTMLElement>) =>
            setBellAnchor(e.currentTarget)
          }
        />
        <NotificationMenu
          anchorEl={bellAnchor}
          open={Boolean(bellAnchor)}
          onClose={() => setBellAnchor(null)}
        />

        <Link
          href="/user"
          aria-label={t('account')}
          style={{
            display: isMdUp ? 'flex' : 'none',
            alignItems: 'center',
            gap: 10,
            color: 'inherit',
            textDecoration: 'none',
            flexShrink: 0,
          }}
        >
          <Avatar sx={{ width: 36, height: 36, bgcolor: navy, fontSize: 15 }}>
            {user?.name?.[0]?.toUpperCase()}
          </Avatar>
          <Box sx={{ display: { xs: 'none', md: 'block' }, lineHeight: 1.2 }}>
            <Typography sx={{ fontSize: 14, fontWeight: 600 }}>
              {user?.name}
            </Typography>
            <Typography sx={{ fontSize: 12, color: muted }}>
              {t(roleKey)}
            </Typography>
          </Box>
        </Link>
      </Box>

      {/* Side menu: fixed on desktop, slide-out drawer on phones */}
      {isMdUp ? (
        <Box
          sx={{
            position: 'fixed',
            top: TOPBAR_HEIGHT,
            bottom: 0,
            left: 0,
            width: SIDEBAR_WIDTH,
            backgroundColor: '#fff',
            borderRight: `1px solid ${hairline}`,
          }}
        >
          {nav}
        </Box>
      ) : (
        <Drawer
          open={drawerOpen}
          onClose={() => setDrawerOpen(false)}
          PaperProps={{ sx: { width: SIDEBAR_WIDTH } }}
        >
          <Box sx={{ pt: 1 }}>{nav}</Box>
        </Drawer>
      )}

      {/* Page content */}
      <Box
        component="main"
        sx={{
          pt: `${TOPBAR_HEIGHT}px`,
          pl: { md: `${SIDEBAR_WIDTH}px` },
        }}
      >
        <Box
          sx={{
            p: { xs: 2, md: fullWidth ? 2 : 4 },
            maxWidth: fullWidth ? 'none' : 1400,
          }}
        >
          {/* Their suggestions page is where they do act: not said there. */}
          {isHelper && router.pathname !== '/admin/approvals' && (
            // Sits partly in the top padding: full-height screens have no room.
            <Box
              data-testid="helper-view-only-hint"
              sx={{
                display: 'flex',
                alignItems: 'center',
                gap: 0.75,
                mt: { xs: -1, md: fullWidth ? -1 : -3 },
                mb: { xs: 1.5, md: 0.75 },
                color: muted,
              }}
            >
              <VisibilityOutlinedIcon sx={{ fontSize: 16 }} />
              <Typography sx={{ fontSize: 13, lineHeight: 1.4 }}>
                {t('helperViewOnlyHint')}
              </Typography>
            </Box>
          )}
          <AdminBadgesContext.Provider value={badges}>
            {children}
          </AdminBadgesContext.Provider>
        </Box>
      </Box>

      <HelperRefusalSnackbar />
    </Box>
  );
}
