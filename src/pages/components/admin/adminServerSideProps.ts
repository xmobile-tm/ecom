import { currentGrade, verifyToken } from '@/pages/api/utils/authMiddleware';
import { REFRESH_SECRET } from '@/pages/api/utils/tokenUtils';
import { canViewAdminPanel, isStaffGrade, isSuperuserGrade } from '@/lib/roles';
import { AUTH_REFRESH_COOKIE_NAME } from '@/pages/lib/constants';
import { GetServerSideProps } from 'next';

/**
 * Shared guard for every /admin page: sends anyone who isn't allowed back to
 * the home page. `superuserOnly` pages let in SUPERUSER only and `staffOnly`
 * pages ADMIN and SUPERUSER; the rest are for looking, so a HELPER gets in too
 * (their changes are refused by the API).
 */
export const adminServerSideProps =
  (superuserOnly = false, { staffOnly = false } = {}): GetServerSideProps =>
  async (ctx) => {
    const locale = ctx.locale || 'ru';
    const redirectHome = {
      redirect: { destination: `/${locale}/`, permanent: false },
    };
    const refreshToken = ctx.req.cookies[AUTH_REFRESH_COOKIE_NAME];
    if (!refreshToken) return redirectHome;

    try {
      const { userId } = await verifyToken(refreshToken, REFRESH_SECRET);
      // The token's grade is as of sign-in; a role change must apply now.
      const grade = await currentGrade(userId);
      let mayOpen = canViewAdminPanel;
      if (staffOnly) mayOpen = isStaffGrade;
      if (superuserOnly) mayOpen = isSuperuserGrade;
      const allowed = mayOpen(grade);
      if (!allowed) return redirectHome;
    } catch {
      return redirectHome;
    }

    return {
      props: {
        messages: (await import(`../../../i18n/${locale}.json`)).default,
      },
    };
  };
