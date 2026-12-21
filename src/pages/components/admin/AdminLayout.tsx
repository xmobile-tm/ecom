import { isStaffGrade, isSuperuserGrade } from '@/lib/roles';
import NotificationBadge from '@/pages/components/NotificationBadge';
import NotificationMenu from '@/pages/components/NotificationMenu';
import useAdminBadges from '@/pages/lib/hooks/useAdminBadges';
import { useUserContext } from '@/pages/lib/UserContext';
import { fontClassName, hairline, fill, muted, navy } from '@/styles/theme';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import LayoutDashboardIcon from '@mui/icons-material/DashboardOutlined';
import MenuIcon from '@mui/icons-material/Menu';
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
import AdminLanguageSelect from './AdminLanguageSelect';
import { isNavPathActive, visibleAdminNav } from './adminNav';

const SIDEBAR_WIDTH = 264;
const TOPBAR_HEIGHT = 64;

interface AdminLayoutProps {
  /** i18n key of the page title. */
  titleKey: string;
  children?: ReactNode;
}

export default function AdminLayout({ titleKey, children }: AdminLayoutProps) {
  const t = useTranslations();
  const router = useRouter();
  const theme = useTheme();
  const isMdUp = useMediaQuery(theme.breakpoints.up('md'));
  const { user, isLoading } = useUserContext();
  const [drawerOpen, setDrawerOpen] = useState(false);

  const isSuperuser = isSuperuserGrade(user?.grade);
  const isStaff = isStaffGrade(user?.grade);
  const badges = useAdminBadges();
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({});
  const [bellAnchor, setBellAnchor] = useState<null | HTMLElement>(null);

  // The server already blocks non-staff; this covers a session that ends
  // while the page is open.
  useEffect(() => {
    if (!isLoading && !isStaff) router.replace('/');
  }, [isLoading, isStaff, router]);

  useEffect(() => {
    setDrawerOpen(false);
  }, [router.pathname]);

  const isActive = (href: string) => isNavPathActive(href, router.pathname);
  // A parent with sub-pages never navigates: clicking only expands/collapses.
  // It starts open while the user is inside its section.
  const isExpanded = (href: string) =>
    openGroups[href] ?? isNavPathActive(href, router.pathname);
  const toggleGroup = (href: string) =>
    setOpenGroups((prev) => ({ ...prev, [href]: !isExpanded(href) }));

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
      {visibleAdminNav(isSuperuser).map((group) => (
        <Box key={group.titleKey ?? 'main'} sx={{ mb: 2 }}>
          {group.titleKey && (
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
          )}
          <List disablePadding>
            {group.items.map(
              ({ href, labelKey, icon: Icon, badge, children: subItems }) => {
                const active = isActive(href);
                const count = badge ? badges[badge] : 0;
                return (
                  <Fragment key={href}>
                    <ListItemButton
                      {...(subItems
                        ? {
                            onClick: () => toggleGroup(href),
                            'aria-expanded': isExpanded(href),
                          }
                        : { component: Link, href })}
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
                      {count > 0 && (
                        <Box
                          component="span"
                          data-testid={`admin-badge-${badge}`}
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
                      )}
                      {subItems && (
                        <ExpandMoreIcon
                          fontSize="small"
                          sx={{
                            ml: 0.5,
                            color: muted,
                            transition: 'transform 0.25s',
                            transform: isExpanded(href)
                              ? 'rotate(180deg)'
                              : 'none',
                          }}
                        />
                      )}
                    </ListItemButton>
                    {subItems && (
                      <Collapse
                        in={isExpanded(href)}
                        timeout={250}
                        unmountOnExit
                      >
                        <List disablePadding sx={{ pl: 4.5, mb: 0.5 }}>
                          {subItems.map((child) => {
                            const childActive = isActive(child.href);
                            return (
                              <ListItemButton
                                key={child.href}
                                component={Link}
                                href={child.href}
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
                              </ListItemButton>
                            );
                          })}
                        </List>
                      </Collapse>
                    )}
                  </Fragment>
                );
              },
            )}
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
          href="/admin"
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
          {t(titleKey)}
        </Typography>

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
            display: 'flex',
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
              {isSuperuser ? t('roleSuperuser') : t('roleAdmin')}
            </Typography>
          </Box>
        </Link>

        {/* Same look and right-edge spot as the shop header's "Admin panel"
            button (Appbar.tsx), which is the last item there too. */}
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
          <Box sx={{ pt: 1 }}>
            <Box sx={{ px: 2, pt: 1 }}>
              <AdminLanguageSelect />
            </Box>
            {nav}
          </Box>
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
        <Box sx={{ p: { xs: 2, md: 4 }, maxWidth: 1400 }}>{children}</Box>
      </Box>
    </Box>
  );
}
