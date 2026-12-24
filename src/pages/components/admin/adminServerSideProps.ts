import { currentGrade, verifyToken } from '@/pages/api/utils/authMiddleware';
import { REFRESH_SECRET } from '@/pages/api/utils/tokenUtils';
import { isStaffGrade, isSuperuserGrade } from '@/lib/roles';
import { AUTH_REFRESH_COOKIE_NAME } from '@/pages/lib/constants';
import { GetServerSideProps } from 'next';

/**
 * Shared guard for every /admin page: sends anyone who isn't allowed back to
 * the home page. `superuserOnly` pages let in SUPERUSER only; the rest let in
 * ADMIN and SUPERUSER.
 */
export const adminServerSideProps =
  (superuserOnly = false): GetServerSideProps =>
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
      const allowed = superuserOnly
        ? isSuperuserGrade(grade)
        : isStaffGrade(grade);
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
