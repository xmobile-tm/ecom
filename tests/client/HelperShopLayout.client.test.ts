// @vitest-environment jsdom

// The floating chat button is not mounted for a Helper (docs/chat-handoff.md).
import Layout from '@/pages/components/Layout';
import { useCategoryContext } from '@/pages/lib/CategoryContext';
import { usePlatform } from '@/pages/lib/PlatformContext';
import { useUserContext } from '@/pages/lib/UserContext';
import { screen } from '@testing-library/react';
import { createElement } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from './helpers/renderWithProviders';

vi.mock('@/pages/components/chat/ChatWidget', () => ({
  default: (): string => 'chat-widget',
}));
vi.mock('@/pages/components/AddEditCategoriesDialog', () => ({
  default: (): null => null,
}));
vi.mock('@/pages/components/AppInstallBar', () => ({
  default: (): null => null,
}));
vi.mock('@/pages/components/Appbar', () => ({ default: (): null => null }));
vi.mock('@/pages/components/Footer', () => ({ default: (): null => null }));
vi.mock('@/pages/components/FcmManager', () => ({ default: (): null => null }));
vi.mock('@/pages/components/seasonal/HomeSnowfall', () => ({
  default: (): null => null,
}));
vi.mock('@/pages/lib/CategoryContext', () => ({
  useCategoryContext: vi.fn(),
}));
vi.mock('@/pages/lib/PlatformContext', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/pages/lib/PlatformContext')>()),
  usePlatform: vi.fn(),
}));
vi.mock('@/pages/lib/PrevProductContext', () => ({
  usePrevProductContext: () => ({}),
}));
vi.mock('@/pages/lib/ProductContext', () => ({
  useProductContext: () => ({}),
}));
vi.mock('@/pages/lib/UserContext', () => ({ useUserContext: vi.fn() }));

describe('Layout chat button', () => {
  it.each([
    ['FREE', 1],
    ['ADMIN', 1],
    ['HELPER', 0],
  ])('for %s', (grade, count) => {
    vi.mocked(usePlatform).mockReturnValue('web');
    vi.mocked(useCategoryContext).mockReturnValue({
      categories: [{}],
    } as never);
    vi.mocked(useUserContext).mockReturnValue({
      user: { id: 'u1', grade },
    } as never);

    // The props type requires children.
    // eslint-disable-next-line react/no-children-prop
    renderWithProviders(createElement(Layout, { children: 'page' }));

    expect(screen.queryAllByText('chat-widget')).toHaveLength(count);
  });
});
