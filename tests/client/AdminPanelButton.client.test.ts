// @vitest-environment jsdom

import CustomAppBar from '@/pages/components/Appbar';
import { useCategoryContext } from '@/pages/lib/CategoryContext';
import { usePlatform } from '@/pages/lib/PlatformContext';
import { useProductContext } from '@/pages/lib/ProductContext';
import { useUserContext } from '@/pages/lib/UserContext';
import { screen } from '@testing-library/react';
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

const renderAs = (grade: string | null) => {
  vi.mocked(useUserContext).mockReturnValue({
    user: grade ? { id: '1', name: 'Test User', grade } : undefined,
    setUser: vi.fn(),
    accessToken: '',
    setAccessToken: vi.fn(),
    isLoading: false,
  } as never);
  renderWithProviders(createElement(CustomAppBar, { showHomeHeader: true }));
};

const adminButton = () => screen.queryByRole('button', { name: 'Admin panel' });

describe.each(['web', 'mobile'] as const)(
  'shop header Admin panel button (%s)',
  (platform) => {
    beforeEach(() => {
      vi.clearAllMocks();
      mockRouter.setCurrentUrl('/');
      mockRouter.locale = 'en';
      vi.mocked(usePlatform).mockReturnValue(platform);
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

    it.each(['HELPER', 'ADMIN', 'SUPERUSER'])(
      'takes %s to the panel',
      async (grade) => {
        renderAs(grade);

        await userEvent.setup().click(adminButton()!);

        expect(mockRouter.pathname).toBe('/admin');
      },
    );

    it.each([
      ['a customer', 'FREE'],
      ['a guest', null],
    ])('is hidden from %s', (_name, grade) => {
      renderAs(grade);

      expect(adminButton()).toBeNull();
    });
  },
);
