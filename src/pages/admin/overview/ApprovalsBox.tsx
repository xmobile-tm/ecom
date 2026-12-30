import { useAdminBadgeCounts } from '@/pages/components/admin/AdminBadgesContext';
import { useUserContext } from '@/pages/lib/UserContext';
import { isStaffGrade } from '@/lib/roles';
import { fontClassName, muted, navy } from '@/styles/theme';
import FactCheckOutlinedIcon from '@mui/icons-material/FactCheckOutlined';
import { Box, Typography } from '@mui/material';
import { useTranslations } from 'next-intl';
import Link from 'next/link';

/**
 * "7 changes waiting": the way to the Approvals page from the Overview. Takes
 * the number from the side-menu counter, so it must be rendered inside
 * AdminLayout.
 */
export default function ApprovalsBox() {
  const t = useTranslations();
  const { user } = useUserContext();
  const { approvals } = useAdminBadgeCounts();

  if (!isStaffGrade(user?.grade) || approvals <= 0) return null;

  return (
    <Box
      component={Link}
      href="/admin/approvals"
      data-testid="overview-approvals"
      sx={{
        display: 'flex',
        alignItems: 'center',
        gap: 1.5,
        p: 2,
        minWidth: 0,
        borderRadius: 3,
        border: '1px solid #f3b6bb',
        backgroundColor: '#fff',
        color: 'inherit',
        textDecoration: 'none',
        transition: 'box-shadow .15s',
        '&:hover': { boxShadow: '0 4px 14px rgba(32,22,110,.12)' },
      }}
    >
      <Box
        sx={{
          width: 44,
          height: 44,
          flexShrink: 0,
          borderRadius: '50%',
          display: 'grid',
          placeItems: 'center',
          color: '#fff',
          background: `linear-gradient(135deg, ${navy}, #7b6fe0)`,
        }}
      >
        <FactCheckOutlinedIcon />
      </Box>
      <Box sx={{ minWidth: 0, flex: 1 }}>
        <Typography
          className={fontClassName.className}
          fontWeight={600}
          fontSize={16}
        >
          {t('adminOverviewApprovals', { count: approvals })}
        </Typography>
        <Typography
          className={fontClassName.className}
          sx={{ color: muted, fontSize: 14 }}
        >
          {t('adminOverviewApprovalsHint')}
        </Typography>
      </Box>
      <Box
        component="span"
        aria-hidden
        sx={{ color: navy, fontWeight: 700, fontSize: 20 }}
      >
        →
      </Box>
    </Box>
  );
}
