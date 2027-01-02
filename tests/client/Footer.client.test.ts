// @vitest-environment jsdom

import Footer from '@/pages/components/Footer';
import { useCategoryContext } from '@/pages/lib/CategoryContext';
import { useChatContext } from '@/pages/lib/ChatContext';
import { useNotificationContext } from '@/pages/lib/NotificationContext';
import { usePlatform } from '@/pages/lib/PlatformContext';
import { useProductContext } from '@/pages/lib/ProductContext';
import { useStalePrices } from '@/pages/lib/StalePricesContext';
import { useUserContext } from '@/pages/lib/UserContext';
import { footerClasses } from '@/styles/classMaps/components/footer';
import { fireEvent, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import mockRouter from 'next-router-mock';
import { createElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { rootPopularCategory } from './helpers/categoryFixtures';
import { renderWithProviders } from './helpers/renderWithProviders';

const mockOpenChatPopup = vi.hoisted(() => vi.fn());

vi.mock('@/pages/lib/CategoryContext', () => ({
  useCategoryContext: vi.fn(),
}));

vi.mock('@/pages/lib/ProductContext', () => ({
  useProductContext: vi.fn(),
}));

vi.mock('@/pages/lib/UserContext', () => ({
  useUserContext: vi.fn(),
}));

vi.mock('@/pages/lib/StalePricesContext', () => ({
  useStalePrices: vi.fn(),
}));

vi.mock('@/pages/lib/NotificationContext', () => ({
  useNotificationContext: vi.fn(),
}));

vi.mock('@/pages/lib/ChatContext', () => ({
  useChatContext: vi.fn(),
}));

vi.mock('@/pages/lib/PlatformContext', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/pages/lib/PlatformContext')>()),
  usePlatform: vi.fn(),
}));

describe('Footer navigation (web category links)', () => {
  const setProducts = vi.fn();
  const setSelectedCategoryId = vi.fn();

  beforeEach(() => {
    mockRouter.setCurrentUrl('/');
    mockRouter.locale = 'tk';
    vi.clearAllMocks();

    const category = rootPopularCategory({
      id: 'footer-category-id',
      slug: 'footer-category-slug',
      name: JSON.stringify({ tk: 'FooterCat', en: 'FooterCat' }),
    });

    vi.mocked(useCategoryContext).mockReturnValue({
      categories: [category],
      setCategories: vi.fn(),
      selectedCategoryId: undefined,
      setSelectedCategoryId,
    });

    vi.mocked(useProductContext).mockReturnValue({
      products: [],
      setProducts,
      selectedProduct: undefined,
      setSelectedProduct: vi.fn(),
      searchKeyword: undefined,
      setSearchKeyword: vi.fn(),
      colorsMap: new Map(),
    });

    vi.mocked(useUserContext).mockReturnValue({
      user: undefined,
      setUser: vi.fn(),
      accessToken: '',
      setAccessToken: vi.fn(),
      isLoading: false,
    });

    vi.mocked(useStalePrices).mockReturnValue({
      staleByProductId: {},
      staleCount: 0,
      refresh: vi.fn(),
    });

    vi.mocked(useNotificationContext).mockReturnValue({
      notifications: [],
    } as never);
    vi.mocked(useChatContext).mockReturnValue({
      openChatPopup: mockOpenChatPopup,
    } as never);
    vi.mocked(usePlatform).mockReturnValue('web');
  });

  it('clears products, selects category, and navigates to /product-category/:slug', async () => {
    const user = userEvent.setup();
    renderWithProviders(createElement(Footer));

    await user.click(screen.getByText('FooterCat'));

    expect(setProducts).toHaveBeenCalledWith([]);
    expect(setSelectedCategoryId).toHaveBeenCalledWith('footer-category-id');
    expect(mockRouter.asPath).toBe('/product-category/footer-category-slug');
  });
});

describe('Footer profile tab red dot', () => {
  beforeEach(() => {
    vi.mocked(useCategoryContext).mockReturnValue({
      categories: [],
      setCategories: vi.fn(),
      selectedCategoryId: undefined,
      setSelectedCategoryId: vi.fn(),
    });
    vi.mocked(useProductContext).mockReturnValue({
      setProducts: vi.fn(),
    } as never);
    vi.mocked(useNotificationContext).mockReturnValue({
      notifications: [],
    } as never);
    vi.mocked(useChatContext).mockReturnValue({
      openChatPopup: mockOpenChatPopup,
    } as never);
    vi.mocked(usePlatform).mockReturnValue('web');
  });

  it('shows while any price is stale', () => {
    vi.mocked(useStalePrices).mockReturnValue({
      staleByProductId: {},
      staleCount: 3,
      refresh: vi.fn(),
    });
    renderWithProviders(createElement(Footer));

    const dot = screen.getByRole('status', {
      name: 'Some prices need updating',
    });
    expect(dot.closest('button')).toHaveTextContent('Profile');
  });

  it('is absent when nothing is stale', () => {
    vi.mocked(useStalePrices).mockReturnValue({
      staleByProductId: {},
      staleCount: 0,
      refresh: vi.fn(),
    });
    renderWithProviders(createElement(Footer));

    expect(
      screen.queryByRole('status', { name: 'Some prices need updating' }),
    ).not.toBeInTheDocument();
  });
});

describe('Footer mobile chat tab', () => {
  beforeEach(() => {
    mockRouter.setCurrentUrl('/');
    mockRouter.locale = 'en';
    vi.clearAllMocks();

    vi.mocked(useCategoryContext).mockReturnValue({
      categories: [],
      setCategories: vi.fn(),
      selectedCategoryId: undefined,
      setSelectedCategoryId: vi.fn(),
    });
    vi.mocked(useProductContext).mockReturnValue({
      setProducts: vi.fn(),
    } as never);
    vi.mocked(useStalePrices).mockReturnValue({
      staleByProductId: {},
      staleCount: 0,
      refresh: vi.fn(),
    });
    vi.mocked(useUserContext).mockReturnValue({
      user: undefined,
      setUser: vi.fn(),
      accessToken: '',
      setAccessToken: vi.fn(),
      isLoading: false,
    });
    vi.mocked(useNotificationContext).mockReturnValue({
      notifications: [],
    } as never);
    vi.mocked(useChatContext).mockReturnValue({
      openChatPopup: mockOpenChatPopup,
    } as never);
    vi.mocked(usePlatform).mockReturnValue('web');
  });

  it('has no Favorites button in the bottom bar', () => {
    renderWithProviders(createElement(Footer));
    const bar = within(screen.getByRole('navigation'));

    expect(
      bar.queryByRole('button', { name: 'Favorites' }),
    ).not.toBeInTheDocument();
  });

  it('routes a guest to /user/signin', async () => {
    const user = userEvent.setup();
    renderWithProviders(createElement(Footer));
    const bar = within(screen.getByRole('navigation'));

    await user.click(bar.getByRole('button', { name: 'Chat' }));
    expect(mockRouter.asPath).toBe('/user/signin');
  });

  it('does not mark Chat active when a guest is on /user/signin', () => {
    mockRouter.setCurrentUrl('/user/signin');
    renderWithProviders(createElement(Footer));
    const bar = within(screen.getByRole('navigation'));
    const chatButton = bar.getByRole('button', { name: 'Chat' });

    expect(chatButton.className).toContain(footerClasses.navItem.inactive);
  });

  it('routes a FREE user to /chat', async () => {
    vi.mocked(useUserContext).mockReturnValue({
      user: { id: 'u1', grade: 'FREE' },
    } as never);
    const user = userEvent.setup();
    renderWithProviders(createElement(Footer));
    const bar = within(screen.getByRole('navigation'));

    await user.click(bar.getByRole('button', { name: 'Chat' }));
    expect(mockRouter.asPath).toBe('/chat');
  });

  it.each(['ADMIN', 'SUPERUSER'])('routes %s to /admin/chat', async (grade) => {
    vi.mocked(useUserContext).mockReturnValue({
      user: { id: 's1', grade },
    } as never);
    const user = userEvent.setup();
    renderWithProviders(createElement(Footer));
    const bar = within(screen.getByRole('navigation'));

    await user.click(bar.getByRole('button', { name: 'Chat' }));
    expect(mockRouter.asPath).toBe('/admin/chat');
  });

  it('shows only unread CHAT_MESSAGE notifications on the Chat badge', () => {
    vi.mocked(useUserContext).mockReturnValue({
      user: { id: 'u1', grade: 'FREE' },
    } as never);
    vi.mocked(useNotificationContext).mockReturnValue({
      notifications: [
        { id: '1', type: 'CHAT_MESSAGE', isRead: false },
        { id: '2', type: 'CHAT_MESSAGE', isRead: false },
        { id: '3', type: 'CHAT_MESSAGE', isRead: true },
        { id: '4', type: 'ORDER_STATUS_UPDATE', isRead: false },
      ],
    } as never);

    renderWithProviders(createElement(Footer));
    const bar = within(screen.getByRole('navigation'));
    const chatButton = bar.getByRole('button', { name: /Chat/ });

    expect(within(chatButton).getByText('2')).toBeInTheDocument();
  });

  it('shows 0 badge count for a guest', () => {
    vi.mocked(useNotificationContext).mockReturnValue({
      notifications: [{ id: '1', type: 'CHAT_MESSAGE', isRead: false }],
    } as never);

    renderWithProviders(createElement(Footer));
    const bar = within(screen.getByRole('navigation'));
    const chatButton = bar.getByRole('button', { name: 'Chat' });

    expect(within(chatButton).queryByText('1')).not.toBeInTheDocument();
  });
});

describe('Footer mobile orders tab', () => {
  beforeEach(() => {
    mockRouter.setCurrentUrl('/');
    mockRouter.locale = 'en';
    vi.clearAllMocks();

    vi.mocked(useCategoryContext).mockReturnValue({
      categories: [],
      setCategories: vi.fn(),
      selectedCategoryId: undefined,
      setSelectedCategoryId: vi.fn(),
    });
    vi.mocked(useProductContext).mockReturnValue({
      setProducts: vi.fn(),
    } as never);
    vi.mocked(useStalePrices).mockReturnValue({
      staleByProductId: {},
      staleCount: 0,
      refresh: vi.fn(),
    });
    vi.mocked(useUserContext).mockReturnValue({
      user: undefined,
      setUser: vi.fn(),
      accessToken: '',
      setAccessToken: vi.fn(),
      isLoading: false,
    });
    vi.mocked(useNotificationContext).mockReturnValue({
      notifications: [],
    } as never);
    vi.mocked(useChatContext).mockReturnValue({
      openChatPopup: mockOpenChatPopup,
    } as never);
    vi.mocked(usePlatform).mockReturnValue('mobile');
  });

  it('has no Cart button in the bottom bar', () => {
    renderWithProviders(createElement(Footer));
    const bar = within(screen.getByRole('navigation'));

    expect(bar.queryByRole('button', { name: 'Cart' })).not.toBeInTheDocument();
  });

  it('routes a guest to /orders', async () => {
    const user = userEvent.setup();
    renderWithProviders(createElement(Footer));
    const bar = within(screen.getByRole('navigation'));

    await user.click(bar.getByRole('button', { name: 'Orders' }));
    expect(mockRouter.asPath).toBe('/orders');
  });

  it('routes a customer to /orders', async () => {
    vi.mocked(useUserContext).mockReturnValue({
      user: { id: 'u1', grade: 'FREE' },
    } as never);
    const user = userEvent.setup();
    renderWithProviders(createElement(Footer));
    const bar = within(screen.getByRole('navigation'));

    await user.click(bar.getByRole('button', { name: 'Orders' }));
    expect(mockRouter.asPath).toBe('/orders');
  });

  it('routes ADMIN to /admin/orders', async () => {
    vi.mocked(useUserContext).mockReturnValue({
      user: { id: 's1', grade: 'ADMIN' },
    } as never);
    const user = userEvent.setup();
    renderWithProviders(createElement(Footer));
    const bar = within(screen.getByRole('navigation'));

    await user.click(bar.getByRole('button', { name: 'Orders' }));
    expect(mockRouter.asPath).toBe('/admin/orders');
  });

  it('marks Orders active on /orders/abc', () => {
    mockRouter.setCurrentUrl('/orders/abc');
    renderWithProviders(createElement(Footer));
    const bar = within(screen.getByRole('navigation'));
    const ordersButton = bar.getByRole('button', { name: 'Orders' });

    expect(ordersButton.className).toContain(footerClasses.navItem.active);
  });
});

describe('Footer desktop help chat link', () => {
  beforeEach(() => {
    mockRouter.setCurrentUrl('/');
    mockRouter.locale = 'en';
    vi.clearAllMocks();

    vi.mocked(useCategoryContext).mockReturnValue({
      categories: [],
      setCategories: vi.fn(),
      selectedCategoryId: undefined,
      setSelectedCategoryId: vi.fn(),
    });
    vi.mocked(useProductContext).mockReturnValue({
      setProducts: vi.fn(),
    } as never);
    vi.mocked(useStalePrices).mockReturnValue({
      staleByProductId: {},
      staleCount: 0,
      refresh: vi.fn(),
    });
    vi.mocked(useNotificationContext).mockReturnValue({
      notifications: [],
    } as never);
    vi.mocked(useChatContext).mockReturnValue({
      openChatPopup: mockOpenChatPopup,
    } as never);
    vi.mocked(useUserContext).mockReturnValue({
      user: { id: 'u1', grade: 'FREE' },
    } as never);
    vi.mocked(usePlatform).mockReturnValue('web');
  });

  it('opens the popup without navigating on plain left click for a web customer', async () => {
    const user = userEvent.setup();
    renderWithProviders(createElement(Footer));

    const link = screen.getByRole('link', { name: 'Support Chat' });
    expect(link).toHaveAttribute('href', '/chat');

    await user.click(link);
    expect(mockOpenChatPopup).toHaveBeenCalledWith(undefined);
    expect(mockRouter.asPath).toBe('/');
  });

  it('does not intercept modifier clicks so the link can open in a new tab', () => {
    renderWithProviders(createElement(Footer));

    const link = screen.getByRole('link', { name: 'Support Chat' });
    fireEvent.click(link, { ctrlKey: true, button: 0 });
    expect(mockOpenChatPopup).not.toHaveBeenCalled();
  });

  it('lets the link navigate on phone without opening the popup', () => {
    vi.mocked(usePlatform).mockReturnValue('mobile');
    renderWithProviders(createElement(Footer));

    const link = screen.getByRole('link', { name: 'Support Chat' });
    // fireEvent returns false when a handler called preventDefault
    expect(fireEvent.click(link)).toBe(true);
    expect(link).toHaveAttribute('href', '/chat');
    expect(mockOpenChatPopup).not.toHaveBeenCalled();
  });

  it('is a floor for the mascot only on a phone', () => {
    const { container, unmount } = renderWithProviders(createElement(Footer));
    expect(container.querySelector('[data-mascot-floor]')).toBeNull();
    unmount();

    vi.mocked(usePlatform).mockReturnValue('mobile');
    renderWithProviders(createElement(Footer));
    expect(screen.getByRole('navigation')).toHaveAttribute('data-mascot-floor');
  });
});
