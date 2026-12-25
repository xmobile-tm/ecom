// @vitest-environment jsdom

import Layout from '@/pages/components/Layout';
import { screen } from '@testing-library/react';
import { createElement } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from './helpers/renderWithProviders';

const nothing = vi.hoisted(() => ({ default: (): null => null }));
vi.mock('@/pages/components/Appbar', () => nothing);
vi.mock('@/pages/components/AppInstallBar', () => nothing);
vi.mock('@/pages/components/Footer', () => nothing);
vi.mock('@/pages/components/FcmManager', () => nothing);
vi.mock('@/pages/components/chat/ChatWidget', () => nothing);
vi.mock('@/pages/components/AddEditCategoriesDialog', () => nothing);
vi.mock('@/pages/components/DeleteDialog', () => nothing);
vi.mock('@/pages/components/seasonal/HomeSnowfall', () => nothing);
vi.mock('@/pages/lib/apis', () => ({
  fetchCategories: vi.fn(async () => ({ success: false })),
  fetchProducts: vi.fn(),
}));
vi.mock('@/pages/lib/UserContext', () => ({ useUserContext: () => ({}) }));
vi.mock('@/pages/lib/CategoryContext', () => ({
  useCategoryContext: () => ({ categories: [] as never[] }),
}));
vi.mock('@/pages/lib/ProductContext', () => ({
  useProductContext: () => ({}),
}));
vi.mock('@/pages/lib/PrevProductContext', () => ({
  usePrevProductContext: () => ({}),
}));
vi.mock('@/pages/lib/PlatformContext', async () => ({
  ...(await vi.importActual<typeof import('@/pages/lib/PlatformContext')>(
    '@/pages/lib/PlatformContext',
  )),
  usePlatform: () => 'mobile',
}));

describe('Layout on mobile', () => {
  // The server HTML is the mobile layout, so this is the only heading a
  // crawler gets on a category page.
  it('renders the page title as the h1', () => {
    renderWithProviders(
      // Layout's type requires `children` among the props.
      // eslint-disable-next-line react/no-children-prop
      createElement(Layout, {
        mobileBackButton: true,
        mobilePageTitle: 'Watches',
        handleHeaderBackButton: vi.fn(),
        children: null,
      }),
    );

    expect(
      screen.getByRole('heading', { level: 1, name: 'Watches' }),
    ).toBeInTheDocument();
  });
});
