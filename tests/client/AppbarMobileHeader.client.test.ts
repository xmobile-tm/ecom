// @vitest-environment jsdom

import CustomAppBar from '@/pages/components/Appbar';
import { useSaleAvailability } from '@/pages/lib/hooks/useSaleAvailability';
import { useCategoryContext } from '@/pages/lib/CategoryContext';
import { usePlatform } from '@/pages/lib/PlatformContext';
import { useProductContext } from '@/pages/lib/ProductContext';
import { useAdminNeedsAttention } from '@/pages/lib/AdminBadgesContext';
import { useUserContext } from '@/pages/lib/UserContext';
import { fireEvent, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import mockRouter from 'next-router-mock';
import { createElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from './helpers/renderWithProviders';

vi.mock('@/pages/lib/CategoryContext', () => ({
  useCategoryContext: vi.fn(),
}));

vi.mock('@/pages/lib/ProductContext', () => ({
  useProductContext: vi.fn(),
}));

vi.mock('@/pages/lib/UserContext', () => ({
  useUserContext: vi.fn(),
}));

vi.mock('@/pages/lib/AdminBadgesContext', () => ({
  useAdminNeedsAttention: vi.fn(),
}));

vi.mock('@/pages/lib/hooks/useSaleAvailability', () => ({
  useSaleAvailability: vi.fn(() => false),
}));

vi.mock('@/pages/lib/PlatformContext', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/pages/lib/PlatformContext')>()),
  usePlatform: vi.fn(),
}));

vi.mock('@/pages/components/CategoryMegaMenu', () => ({
  default: (): null => null,
}));

vi.mock('@/pages/components/NotificationMenu', () => ({
  default: (): null => null,
}));

const setUser = (user: unknown) =>
  vi.mocked(useUserContext).mockReturnValue({
    user,
    setUser: vi.fn(),
    accessToken: '',
    setAccessToken: vi.fn(),
    isLoading: false,
  } as never);

const setNeedsAttention = (needsAttention: boolean) =>
  vi.mocked(useAdminNeedsAttention).mockReturnValue(needsAttention);

const renderHeader = () =>
  renderWithProviders(createElement(CustomAppBar, { showHomeHeader: true }));

describe('mobile home header', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setNeedsAttention(false);
    mockRouter.setCurrentUrl('/');
    mockRouter.locale = 'en';
    vi.mocked(usePlatform).mockReturnValue('mobile');
    vi.mocked(useCategoryContext).mockReturnValue({
      categories: [],
      setSelectedCategoryId: vi.fn(),
    } as never);
    vi.mocked(useProductContext).mockReturnValue({
      setProducts: vi.fn(),
      searchKeyword: '',
      setSearchKeyword: vi.fn(),
    } as never);
  });

  it('shows the logo without greeting, sign-in or bell for a guest', () => {
    setUser(undefined);
    renderHeader();

    expect(screen.getByAltText('Xmobile')).toBeTruthy();
    expect(screen.queryByText('Sign in')).toBeNull();
    expect(screen.queryByLabelText('notifications')).toBeNull();
  });

  it('shows the logo and the bell for a signed-in user', () => {
    setUser({ id: 1, name: 'Test User' });
    renderHeader();

    expect(screen.getByAltText('Xmobile')).toBeTruthy();
    expect(screen.getByLabelText('notifications')).toBeTruthy();
  });

  it('opens favorites from the mobile header for a guest', async () => {
    setUser(undefined);
    renderHeader();

    await userEvent
      .setup()
      .click(screen.getByRole('button', { name: 'Favorites' }));

    expect(mockRouter.asPath).toBe('/favorites');
  });

  it('opens favorites from the mobile header for a signed-in user', async () => {
    setUser({ id: 1, name: 'Test User' });
    renderHeader();

    await userEvent
      .setup()
      .click(screen.getByRole('button', { name: 'Favorites' }));

    expect(mockRouter.asPath).toBe('/favorites');
  });

  it('has no sale link, even while something is on sale', () => {
    setUser(undefined);
    vi.mocked(useSaleAvailability).mockReturnValue(true);
    renderHeader();

    expect(screen.queryByRole('link', { name: 'Sale' })).toBeNull();
  });

  it('has the sale link in the web header', () => {
    setUser(undefined);
    vi.mocked(usePlatform).mockReturnValue('web');
    vi.mocked(useSaleAvailability).mockReturnValue(true);
    renderHeader();

    expect(
      screen.getByRole('link', { name: 'Sale' }).getAttribute('href'),
    ).toBe('/sale');
  });

  it('has no sale link in the web header when nothing is on sale', () => {
    setUser(undefined);
    vi.mocked(usePlatform).mockReturnValue('web');
    vi.mocked(useSaleAvailability).mockReturnValue(false);
    renderHeader();

    expect(screen.queryByRole('link', { name: 'Sale' })).toBeNull();
  });

  it('Find pushes the term into the home URL immediately', async () => {
    setUser(undefined);
    renderHeader();

    fireEvent.change(screen.getByRole('textbox'), {
      target: { value: 'iphone' },
    });
    await userEvent
      .setup()
      .click(screen.getByRole('button', { name: 'Search' }));

    expect(mockRouter.query.searchKeyword).toBe('iphone');
  });

  it.each(['mobile', 'web'] as const)(
    'puts the red dot on the Admin panel button while something needs attention (%s)',
    (platform) => {
      vi.mocked(usePlatform).mockReturnValue(platform);
      setUser({ id: 1, name: 'Test Admin', grade: 'ADMIN' });
      setNeedsAttention(true);
      renderHeader();

      // getByRole also fails if a second dot is left on the profile icon.
      const dot = screen.getByRole('status', {
        name: 'Something in the admin panel needs attention',
      });
      expect(dot.closest('button')).toBe(
        screen.getByRole('button', { name: /Admin panel/ }),
      );
    },
  );

  it.each(['mobile', 'web'] as const)(
    'has no red dot when nothing needs attention (%s)',
    (platform) => {
      vi.mocked(usePlatform).mockReturnValue(platform);
      setUser({ id: 1, name: 'Test Admin', grade: 'ADMIN' });
      renderHeader();

      expect(
        screen.queryByRole('status', {
          name: 'Something in the admin panel needs attention',
        }),
      ).toBeNull();
    },
  );
});
