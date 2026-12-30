import { currentGrade, verifyToken } from '@/pages/api/utils/authMiddleware';
import { adminServerSideProps } from '@/pages/components/admin/adminServerSideProps';
import type { GetServerSidePropsContext } from 'next';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/pages/api/utils/authMiddleware', () => ({
  currentGrade: vi.fn(),
  verifyToken: vi.fn(),
}));
vi.mock('@/pages/api/utils/tokenUtils', () => ({ REFRESH_SECRET: 's' }));

const ctx = (cookie?: string) =>
  ({
    locale: 'en',
    req: { cookies: cookie ? { REFRESH_TOKEN: cookie } : {} },
  }) as unknown as GetServerSidePropsContext;

const grantedTo = async (superuserOnly: boolean, grade?: string) => {
  if (grade) {
    vi.mocked(verifyToken).mockResolvedValue({ userId: 'u1' } as never);
    vi.mocked(currentGrade).mockResolvedValue(grade as never);
  }
  const result = await adminServerSideProps(superuserOnly)(
    ctx(grade ? 'tok' : undefined),
  );
  return 'props' in result;
};

describe('adminServerSideProps', () => {
  beforeEach(() => vi.clearAllMocks());

  it('sends a signed-out visitor and a customer home', async () => {
    expect(await grantedTo(false)).toBe(false);
    expect(await grantedTo(false, 'FREE')).toBe(false);
  });

  it('lets ADMIN into staff pages but not System pages', async () => {
    expect(await grantedTo(false, 'ADMIN')).toBe(true);
    expect(await grantedTo(true, 'ADMIN')).toBe(false);
  });

  it('lets a HELPER look, but not into System or staff-only pages', async () => {
    expect(await grantedTo(false, 'HELPER')).toBe(true);
    expect(await grantedTo(true, 'HELPER')).toBe(false);
    const staffPage = await adminServerSideProps(false, { staffOnly: true })(
      ctx('tok'),
    );
    expect('props' in staffPage).toBe(false);
  });

  it('keeps staff-only pages open to ADMIN and SUPERUSER', async () => {
    vi.mocked(verifyToken).mockResolvedValue({ userId: 'u1' } as never);
    for (const grade of ['ADMIN', 'SUPERUSER']) {
      vi.mocked(currentGrade).mockResolvedValue(grade as never);
      // eslint-disable-next-line no-await-in-loop
      const result = await adminServerSideProps(false, { staffOnly: true })(
        ctx('tok'),
      );
      expect('props' in result).toBe(true);
    }
  });

  it('goes by the current grade, not the one in the cookie', async () => {
    vi.mocked(verifyToken).mockResolvedValue({
      userId: 'u1',
      grade: 'ADMIN',
    } as never);
    vi.mocked(currentGrade).mockResolvedValue('FREE' as never);
    const result = await adminServerSideProps()(ctx('tok'));
    expect('props' in result).toBe(false);
  });

  it('lets SUPERUSER into both', async () => {
    expect(await grantedTo(false, 'SUPERUSER')).toBe(true);
    expect(await grantedTo(true, 'SUPERUSER')).toBe(true);
  });
});
