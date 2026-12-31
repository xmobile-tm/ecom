// @vitest-environment jsdom

import enMessages from '@/i18n/en.json';
import { STAFF_GROUP_SESSION_ID } from '@/lib/staffGroupChat';
import type { SecondHandCard as SecondHandCardItem } from '@/lib/secondHand/types';
import CustomAppBar from '@/pages/components/Appbar';
import ChatWindow from '@/pages/components/chat/ChatWindow';
import Footer from '@/pages/components/Footer';
import ShopSwitch from '@/pages/components/secondHand/ShopSwitch';
import Home, { getServerSideProps as homeGssp } from '@/pages/index.page';
import { getServerSideProps as sitemapGssp } from '@/pages/sitemap.xml.page';
import { useCategoryContext } from '@/pages/lib/CategoryContext';
import { setChatDraft } from '@/pages/lib/chatDrafts';
import { useChatContext } from '@/pages/lib/ChatContext';
import { useBrandProducts } from '@/pages/lib/hooks/useBrandProducts';
import { useHomeSearch } from '@/pages/lib/hooks/useHomeSearch';
import { useSaleAvailability } from '@/pages/lib/hooks/useSaleAvailability';
import {
  reportSecondHandCount,
  resetSecondHandCount,
  useHasSecondHand,
} from '@/pages/lib/hooks/useSecondHandCount';
import { useNotificationContext } from '@/pages/lib/NotificationContext';
import {
  setPendingChatText,
  takePendingChatText,
} from '@/pages/lib/pendingChatText';
import { usePlatform } from '@/pages/lib/PlatformContext';
import { useProductContext } from '@/pages/lib/ProductContext';
import { useStalePrices } from '@/pages/lib/StalePricesContext';
import type { ChatSession } from '@/pages/lib/types';
import { useUserContext } from '@/pages/lib/UserContext';
import { appbarClasses } from '@/styles/classMaps/components/appbar';
import { act, renderHook, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { GetServerSidePropsContext } from 'next';
import mockRouter from 'next-router-mock';
import { createElement, ReactNode, StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from './helpers/renderWithProviders';

const mockListVisible = vi.fn();
const mockListForSitemap = vi.fn();
vi.mock('@/lib/secondHand/listings', () => ({
  listVisible: (...args: unknown[]) => mockListVisible(...args),
  listForSitemap: (...args: unknown[]) => mockListForSitemap(...args),
}));

vi.mock('@/lib/dbClient', () => ({
  default: {
    product: { findMany: vi.fn().mockResolvedValue([]) },
    category: { findMany: vi.fn().mockResolvedValue([]) },
  },
}));

vi.mock('@/pages/lib/apis', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/pages/lib/apis')>()),
  fetchProducts: vi.fn().mockResolvedValue([]),
}));

vi.mock('@/lib/promoBanners', () => ({
  getStorefrontBanners: vi.fn().mockResolvedValue([]),
}));
vi.mock('@/lib/homeBrands', () => ({
  getHomeBrands: vi.fn().mockResolvedValue([]),
}));
vi.mock('@/lib/homeNewProducts', () => ({
  getHomeNewProductCategoryIds: vi.fn().mockResolvedValue([]),
}));
vi.mock('geoip-lite', () => ({ default: { lookup: vi.fn() } }));

vi.mock('@/pages/lib/PlatformContext', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/pages/lib/PlatformContext')>()),
  usePlatform: vi.fn(() => 'web'),
}));
vi.mock('@/pages/lib/CategoryContext', () => ({
  useCategoryContext: vi.fn(() => ({
    categories: [],
    setSelectedCategoryId: vi.fn(),
  })),
}));
vi.mock('@/pages/lib/ProductContext', () => ({
  useProductContext: vi.fn(() => ({
    setProducts: vi.fn(),
    searchKeyword: '',
    setSearchKeyword: vi.fn(),
  })),
}));
vi.mock('@/pages/lib/UserContext', () => ({
  useUserContext: vi.fn(() => ({
    user: undefined,
    setUser: vi.fn(),
    accessToken: '',
    setAccessToken: vi.fn(),
    isLoading: false,
  })),
}));
vi.mock('@/pages/lib/StalePricesContext', () => ({
  useStalePrices: vi.fn(() => ({
    staleByProductId: {},
    staleCount: 0,
    refresh: vi.fn(),
  })),
}));
vi.mock('@/pages/lib/NotificationContext', () => ({
  useNotificationContext: vi.fn(() => ({
    notifications: [],
    unreadCount: 0,
  })),
}));
vi.mock('@/pages/lib/ChatContext', () => ({
  useChatContext: vi.fn(),
}));
vi.mock('@/pages/components/NotificationPrompt', () => ({
  useNotificationPrompt: () => ({ promptNotifications: vi.fn() }),
}));
vi.mock('@/pages/lib/hooks/useSaleAvailability', () => ({
  useSaleAvailability: vi.fn(() => false),
  reportSaleAvailability: vi.fn(),
}));
vi.mock('@/pages/lib/hooks/useHomeSearch', () => ({
  useHomeSearch: vi.fn(() => ({
    isSearching: false,
    results: [],
    isLoading: false,
    hasMore: false,
    failed: false,
    retry: vi.fn(),
    sentinelRef: { current: null },
  })),
}));
vi.mock('@/pages/lib/hooks/useBrandProducts', () => ({
  useBrandProducts: vi.fn(() => ({
    products: [],
    isLoading: false,
    failed: false,
    retry: vi.fn(),
  })),
}));
vi.mock('@/pages/lib/hooks/useImagelessProducts', () => ({
  useImagelessProducts: vi.fn(() => null),
}));
vi.mock('@/pages/lib/hooks/usePricelessProducts', () => ({
  usePricelessProducts: vi.fn(() => null),
}));
vi.mock('@/pages/components/CategoryMegaMenu', () => ({
  default: (): null => null,
}));
vi.mock('@/pages/components/NotificationMenu', () => ({
  default: (): null => null,
}));
vi.mock('@/pages/components/EndlessFeed', () => ({
  default: (): null => null,
}));
vi.mock('@/pages/components/Layout', () => ({
  default: ({ children }: { children: ReactNode }) => children,
}));
vi.mock('@/pages/components/HomePromoTile', () => ({
  default: (): null => null,
}));
vi.mock('@/pages/components/PopularCategoriesSection', () => ({
  default: (): null => null,
  CategoryImage: (): null => null,
}));
vi.mock('@/pages/components/ProductCard', () => ({
  default: ({ product }: { product: { name: string } }) =>
    createElement('div', { 'data-testid': 'product-card' }, product.name),
}));
vi.mock('@/pages/components/PromoBannerSection', () => ({
  default: () => createElement('div', { 'data-testid': 'promo-banner' }),
}));
vi.mock('@/pages/components/SkeletonLoader', () => ({
  ProductGridSkeleton: (): null => null,
}));
vi.mock('@/pages/components/secondHand/SecondHandCard', () => ({
  default: ({ item }: { item: SecondHandCardItem }) =>
    createElement('div', { 'data-testid': 'second-hand-card' }, item.model),
}));

const makeSecondHandCard = (index: number): SecondHandCardItem => ({
  slug: `iphone-${index}`,
  device: 'PHONE',
  brandName: 'Apple',
  model: `iPhone ${index}`,
  color: 'Black',
  priceTmt: 5000 + index * 100,
  imgUrl: `img-${index}.webp`,
  condition: 'EXCELLENT',
  seller: 'XMOBILE',
  sellerCity: null,
  storageGb: 128,
  batteryHealth: 90,
});

const makeSession = (
  id = 'session-1',
  status: ChatSession['status'] = 'ACTIVE',
): ChatSession => ({
  id,
  status,
  createdAt: '2026-12-22T10:00:00.000Z',
  updatedAt: '2026-12-22T10:00:00.000Z',
});

const baseChatContext = (
  overrides: Partial<ReturnType<typeof useChatContext>> = {},
): ReturnType<typeof useChatContext> =>
  ({
    messages: [],
    currentSession: makeSession(),
    isConnected: true,
    sendMessage: vi.fn(),
    retryMessage: vi.fn(),
    reactToMessage: vi.fn(),
    loadOlder: vi.fn(),
    loadMessages: vi.fn(),
    hasOlder: false,
    isLoadingOlder: false,
    historyStatus: 'ready' as const,
    openChatPopup: vi.fn(),
    ...overrides,
  }) as unknown as ReturnType<typeof useChatContext>;

describe('useSecondHandCount', () => {
  beforeEach(() => {
    resetSecondHandCount();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('asks GET /api/second-hand/count once and flips to true when count > 0', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ success: true, data: { count: 4 } }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const first = renderHook(() => useHasSecondHand());
    expect(first.result.current).toBe(false);
    await act(async () => {});
    expect(first.result.current).toBe(true);

    const second = renderHook(() => useHasSecondHand());
    await act(async () => {});
    expect(second.result.current).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith('/api/second-hand/count');
  });

  it('stays false when count is 0 or request fails without asking again', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const fetchMock = vi.fn().mockRejectedValue(new Error('offline'));
    vi.stubGlobal('fetch', fetchMock);

    const failed = renderHook(() => useHasSecondHand());
    await act(async () => {});
    expect(failed.result.current).toBe(false);

    const next = renderHook(() => useHasSecondHand());
    await act(async () => {});
    expect(next.result.current).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('skips the fetch when reportSecondHandCount is called first', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const view = renderHook(() => useHasSecondHand());
    act(() => {
      reportSecondHandCount(2);
    });
    await act(async () => {});

    expect(view.result.current).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('ShopSwitch', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders equal-half mobile navigation links with active state on new or secondHand', () => {
    vi.mocked(usePlatform).mockReturnValue('mobile');
    const { rerender } = renderWithProviders(
      createElement(ShopSwitch, { active: 'new' }),
      { locale: 'en' },
    );

    const nav = screen.getByRole('navigation');
    const newLink = within(nav).getByRole('link', {
      name: enMessages.secondHandNew,
    });
    const usedLink = within(nav).getByRole('link', {
      name: enMessages.secondHandSwitch,
    });

    expect(newLink).toHaveAttribute('href', '/');
    expect(usedLink).toHaveAttribute('href', '/second-hand');
    expect(newLink).toHaveAttribute('aria-current', 'page');
    expect(usedLink).not.toHaveAttribute('aria-current');
    expect(newLink.className).toContain('bg-navy');
    expect(newLink.className).toContain('text-white');

    rerender(createElement(ShopSwitch, { active: 'secondHand' }));
    expect(usedLink).toHaveAttribute('aria-current', 'page');
    expect(newLink).not.toHaveAttribute('aria-current');
    expect(usedLink.className).toContain('bg-navy');
    expect(usedLink.className).toContain('text-white');
  });

  it('renders nothing on desktop', () => {
    vi.mocked(usePlatform).mockReturnValue('web');
    renderWithProviders(createElement(ShopSwitch, { active: 'new' }), {
      locale: 'en',
    });

    expect(screen.queryByRole('navigation')).not.toBeInTheDocument();
  });
});

describe('Appbar second-hand link', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetSecondHandCount();
    mockRouter.setCurrentUrl('/');
    mockRouter.locale = 'en';
    vi.mocked(usePlatform).mockReturnValue('web');
    vi.mocked(useCategoryContext).mockReturnValue({
      categories: [],
      setSelectedCategoryId: vi.fn(),
    } as never);
    vi.mocked(useProductContext).mockReturnValue({
      setProducts: vi.fn(),
      searchKeyword: '',
      setSearchKeyword: vi.fn(),
    } as never);
    vi.mocked(useUserContext).mockReturnValue({
      user: undefined,
      setUser: vi.fn(),
      accessToken: '',
      setAccessToken: vi.fn(),
      isLoading: false,
    } as never);
    vi.mocked(useSaleAvailability).mockReturnValue(true);
  });

  it('hides the link when there are no second-hand ads', () => {
    reportSecondHandCount(0);
    renderWithProviders(createElement(CustomAppBar, { showHomeHeader: true }), {
      locale: 'en',
    });

    expect(
      screen.queryByRole('link', { name: enMessages.secondHand }),
    ).not.toBeInTheDocument();
  });

  it('shows the link after Sale with active state on /second-hand and /second-hand/[slug]', () => {
    reportSecondHandCount(3);
    const { rerender } = renderWithProviders(
      createElement(CustomAppBar, { showHomeHeader: true }),
      { locale: 'en' },
    );

    const saleLink = screen.getByRole('link', { name: enMessages.sale });
    const shLink = screen.getByRole('link', { name: enMessages.secondHand });
    expect(shLink).toHaveAttribute('href', '/second-hand');
    expect(shLink).not.toHaveAttribute('aria-current');
    expect(shLink.className).toContain(appbarClasses.web.secondHandLinkIdle);
    expect(saleLink.compareDocumentPosition(shLink)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );

    mockRouter.setCurrentUrl('/second-hand');
    rerender(createElement(CustomAppBar, { showHomeHeader: true }));
    expect(
      screen.getByRole('link', { name: enMessages.secondHand }),
    ).toHaveAttribute('aria-current', 'page');
    expect(
      screen.getByRole('link', { name: enMessages.secondHand }).className,
    ).toContain(appbarClasses.web.secondHandLinkActive);

    mockRouter.setCurrentUrl('/second-hand/[slug]');
    rerender(createElement(CustomAppBar, { showHomeHeader: true }));
    expect(
      screen.getByRole('link', { name: enMessages.secondHand }),
    ).toHaveAttribute('aria-current', 'page');
  });
});

describe('Home second-hand integration', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetSecondHandCount();
    mockRouter.setCurrentUrl('/');
    mockRouter.locale = 'en';
    vi.mocked(useHomeSearch).mockReturnValue({
      isSearching: false,
      results: [],
      isLoading: false,
      hasMore: false,
      failed: false,
      retry: vi.fn(),
      sentinelRef: { current: null },
    });
    vi.mocked(useBrandProducts).mockReturnValue({
      products: [],
      isLoading: false,
      failed: false,
      retry: vi.fn(),
    });
  });

  const renderHome = (
    platform: 'web' | 'mobile',
    secondHand: { items: SecondHandCardItem[]; total: number } | null,
    opts: { isSearching?: boolean } = {},
  ) => {
    vi.mocked(usePlatform).mockReturnValue(platform);
    if (opts.isSearching) {
      vi.mocked(useHomeSearch).mockReturnValue({
        isSearching: true,
        results: [],
        isLoading: false,
        hasMore: false,
        failed: false,
        retry: vi.fn(),
        sentinelRef: { current: null },
      });
    }
    return renderWithProviders(
      createElement(Home, {
        banners: [],
        initialProducts: [],
        newProductGroups: [],
        recommendedProducts: [],
        initialSearch: null,
        brands: [],
        initialBrand: null,
        saleProducts: [{ id: 's1', name: 'Sale 1' }],
        hasMoreSale: false,
        secondHand,
      } as never),
      { locale: 'en' },
    );
  };

  it('getServerSideProps loads up to 10 items + total and survives listVisible failure', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    mockListVisible.mockResolvedValueOnce({
      items: Array.from({ length: 12 }, (_, i) => makeSecondHandCard(i)),
      total: 12,
      pageCount: 1,
    });

    const okResult = await homeGssp({
      req: { headers: {}, socket: {} },
      res: { setHeader: vi.fn() },
      query: {},
      locale: 'en',
      defaultLocale: 'ru',
    } as unknown as GetServerSidePropsContext);
    const okProps = (okResult as { props: Record<string, unknown> }).props;
    expect(mockListVisible).toHaveBeenCalledWith({ sort: 'newest', page: 1 });
    expect(okProps.secondHand).toEqual({
      items: Array.from({ length: 10 }, (_, i) => makeSecondHandCard(i)),
      total: 12,
    });

    mockListVisible.mockRejectedValueOnce(new Error('db down'));
    const failResult = await homeGssp({
      req: { headers: {}, socket: {} },
      res: { setHeader: vi.fn() },
      query: {},
      locale: 'en',
      defaultLocale: 'ru',
    } as unknown as GetServerSidePropsContext);
    const failProps = (failResult as { props: Record<string, unknown> }).props;
    expect(failProps.secondHand).toBeNull();
  });

  it('mobile shows ShopSwitch above banner only when total > 0 and not searching, and no card section', () => {
    const items = [makeSecondHandCard(1), makeSecondHandCard(2)];
    const { unmount } = renderHome('mobile', { items, total: 2 });

    const nav = screen.getByRole('navigation');
    const banner = screen.getByTestId('promo-banner');
    expect(nav.compareDocumentPosition(banner)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    expect(
      screen.queryByRole('heading', { name: enMessages.secondHand }),
    ).not.toBeInTheDocument();
    expect(screen.queryAllByTestId('second-hand-card')).toHaveLength(0);
    unmount();

    const empty = renderHome('mobile', { items: [], total: 0 });
    expect(screen.queryByRole('navigation')).not.toBeInTheDocument();
    empty.unmount();

    const searching = renderHome(
      'mobile',
      { items, total: 2 },
      { isSearching: true },
    );
    expect(screen.queryByRole('navigation')).not.toBeInTheDocument();
    searching.unmount();
  });

  it('desktop shows first 5 cards after sale with notice and view all link only when items exist', () => {
    const items = Array.from({ length: 7 }, (_, i) => makeSecondHandCard(i));
    const { unmount } = renderHome('web', { items, total: 7 });

    const headings = screen
      .getAllByRole('heading', { level: 2 })
      .map((h) => h.textContent);
    expect(headings.indexOf(enMessages.onSaleProducts)).toBeLessThan(
      headings.indexOf(enMessages.secondHand),
    );
    expect(screen.getByText(enMessages.secondHandListNotice)).toBeVisible();
    expect(screen.getAllByTestId('second-hand-card')).toHaveLength(5);

    const viewAllLinks = screen
      .getAllByRole('link', { name: enMessages.viewAll })
      .map((el) => el.getAttribute('href'));
    expect(viewAllLinks).toContain('/second-hand');
    unmount();

    renderHome('web', { items: [], total: 0 });
    expect(
      screen.queryByRole('heading', { name: enMessages.secondHand }),
    ).not.toBeInTheDocument();
  });
});

describe('Footer trust strip on second-hand routes', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockRouter.locale = 'en';
    vi.mocked(usePlatform).mockReturnValue('web');
    vi.mocked(useChatContext).mockReturnValue(baseChatContext() as never);
    vi.mocked(useUserContext).mockReturnValue({
      user: undefined,
      setUser: vi.fn(),
      accessToken: '',
      setAccessToken: vi.fn(),
      isLoading: false,
    } as never);
    vi.mocked(useNotificationContext).mockReturnValue({
      notifications: [],
    } as never);
    vi.mocked(useStalePrices).mockReturnValue({
      staleByProductId: {},
      staleCount: 0,
      refresh: vi.fn(),
    });
  });

  it('shows the trust strip, tagline and cash-on-delivery badge on regular desktop pages', () => {
    mockRouter.setCurrentUrl('/product');
    renderWithProviders(createElement(Footer), { locale: 'en' });

    expect(screen.getByText(enMessages.officialWarranty)).toBeInTheDocument();
    expect(screen.getByText(enMessages.nationwideDelivery)).toBeInTheDocument();
    expect(screen.getByText(enMessages.footerTagline)).toBeInTheDocument();
    expect(
      screen.getAllByText(enMessages.cashOnDelivery).length,
    ).toBeGreaterThanOrEqual(2);
  });

  it('keeps tagline and cash-on-delivery badge on home while hiding the trust strip', () => {
    mockRouter.setCurrentUrl('/');
    renderWithProviders(createElement(Footer), { locale: 'en' });

    expect(
      screen.queryByText(enMessages.officialWarranty),
    ).not.toBeInTheDocument();
    expect(screen.getByText(enMessages.footerTagline)).toBeInTheDocument();
    expect(screen.getByText(enMessages.cashOnDelivery)).toBeInTheDocument();
  });

  it.each(['/second-hand', '/second-hand/[slug]', '/second-hand/iphone-15'])(
    'hides the trust strip, tagline and cash-on-delivery badge on %s',
    (pathname) => {
      mockRouter.setCurrentUrl(pathname);
      renderWithProviders(createElement(Footer), { locale: 'en' });

      expect(
        screen.queryByText(enMessages.officialWarranty),
      ).not.toBeInTheDocument();
      expect(
        screen.queryByText(enMessages.nationwideDelivery),
      ).not.toBeInTheDocument();
      expect(
        screen.queryByText(enMessages.footerTagline),
      ).not.toBeInTheDocument();
      expect(
        screen.queryByText(enMessages.cashOnDelivery),
      ).not.toBeInTheDocument();
    },
  );
});

describe('pendingChatText and ChatWindow', () => {
  beforeEach(() => {
    localStorage.clear();
    takePendingChatText('cleanup');
    vi.clearAllMocks();
    vi.mocked(usePlatform).mockReturnValue('web');
    vi.mocked(useUserContext).mockReturnValue({
      user: { id: 'user-1', grade: 'FREE', name: 'Customer' },
    } as never);
    vi.mocked(useChatContext).mockReturnValue(baseChatContext() as never);
  });

  afterEach(() => {
    vi.useRealTimers();
    localStorage.clear();
    takePendingChatText('cleanup');
  });

  it('returns pending text only for the same user within 5 minutes and always clears it', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-31T10:00:00.000Z'));

    setPendingChatText('For user 1', 'user-1');
    expect(takePendingChatText('user-2')).toBeNull();
    // Must be cleared even after a mismatched user attempted to take it.
    expect(takePendingChatText('user-1')).toBeNull();

    setPendingChatText('Still fresh', 'user-1');
    vi.advanceTimersByTime(5 * 60 * 1000);
    expect(takePendingChatText('user-1')).toBe('Still fresh');
    expect(takePendingChatText('user-1')).toBeNull();

    setPendingChatText('Too old', 'user-1');
    vi.advanceTimersByTime(5 * 60 * 1000 + 1);
    expect(takePendingChatText('user-1')).toBeNull();
  });

  it('puts pending text into a customer box on open without sending, even in StrictMode', () => {
    const sendMessage = vi.fn();
    vi.mocked(useChatContext).mockReturnValue(
      baseChatContext({ sendMessage }) as never,
    );
    setPendingChatText('Is this still available? iPhone 15', 'user-1');

    renderWithProviders(
      createElement(StrictMode, null, createElement(ChatWindow)),
      { locale: 'en' },
    );

    expect(screen.getByRole('textbox')).toHaveValue(
      'Is this still available? iPhone 15',
    );
    expect(sendMessage).not.toHaveBeenCalled();
    expect(takePendingChatText('user-1')).toBeNull();
  });

  it('appends pending text on a new line after a saved draft', () => {
    setChatDraft('user-1', 'session-1', 'Hello there');
    setPendingChatText('Is this still available?', 'user-1');

    renderWithProviders(createElement(ChatWindow), { locale: 'en' });

    expect(screen.getByRole('textbox')).toHaveValue(
      'Hello there\nIs this still available?',
    );
  });

  it('applies pending text when the customer popup is already open and mounted', async () => {
    const user = userEvent.setup();
    renderWithProviders(createElement(ChatWindow), { locale: 'en' });

    await user.type(screen.getByRole('textbox'), 'Quick question');

    act(() => {
      setPendingChatText('Report ad: iPhone 13', 'user-1');
    });

    expect(screen.getByRole('textbox')).toHaveValue(
      'Quick question\nReport ad: iPhone 13',
    );
  });

  it('waits until a customer session is created or reopened within 5 minutes and then fills the box', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-31T10:00:00.000Z'));
    setPendingChatText('Is this still available? Watch', 'user-1');
    vi.mocked(useChatContext).mockReturnValue(
      baseChatContext({ currentSession: undefined }) as never,
    );

    const { rerender } = renderWithProviders(createElement(ChatWindow), {
      locale: 'en',
    });
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();

    vi.advanceTimersByTime(4 * 60 * 1000);
    vi.mocked(useChatContext).mockReturnValue(
      baseChatContext({ currentSession: makeSession('new-session') }) as never,
    );
    rerender(createElement(ChatWindow));

    expect(screen.getByRole('textbox')).toHaveValue(
      'Is this still available? Watch',
    );
  });

  it('does not leak pending text from one customer to another customer', () => {
    setPendingChatText('Customer A inquiry', 'user-1');
    vi.mocked(useUserContext).mockReturnValue({
      user: { id: 'user-2', grade: 'FREE', name: 'Customer B' },
    } as never);

    renderWithProviders(createElement(ChatWindow), { locale: 'en' });

    expect(screen.getByRole('textbox')).toHaveValue('');
    expect(takePendingChatText('user-1')).toBeNull();
  });

  it('does not resurrect sent or deleted pending text when ChatInput remounts on the same session', async () => {
    const user = userEvent.setup();
    const sendMessage = vi.fn();
    vi.mocked(useChatContext).mockReturnValue(
      baseChatContext({ sendMessage }) as never,
    );
    setPendingChatText('Is this still available? iPhone 15', 'user-1');

    const { rerender } = renderWithProviders(createElement(ChatWindow), {
      locale: 'en',
    });
    const box = screen.getByRole('textbox');
    expect(box).toHaveValue('Is this still available? iPhone 15');

    await user.click(screen.getByRole('button', { name: enMessages.chatSend }));
    expect(sendMessage).toHaveBeenCalledWith(
      'Is this still available? iPhone 15',
    );
    expect(box).toHaveValue('');

    // Session closes (ChatInput unmounts) and later reopens (ChatInput remounts).
    vi.mocked(useChatContext).mockReturnValue(
      baseChatContext({
        sendMessage,
        currentSession: makeSession('session-1', 'CLOSED'),
      }) as never,
    );
    rerender(createElement(ChatWindow));
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();

    vi.mocked(useChatContext).mockReturnValue(
      baseChatContext({
        sendMessage,
        currentSession: makeSession('session-1', 'ACTIVE'),
      }) as never,
    );
    rerender(createElement(ChatWindow));
    expect(screen.getByRole('textbox')).toHaveValue('');
  });

  it('never puts pending text into an admin window and leaves it untouched', () => {
    setPendingChatText('Customer inquiry', 'user-1');
    vi.mocked(useUserContext).mockReturnValue({
      user: { id: 'admin-1', grade: 'ADMIN', name: 'Admin' },
    } as never);

    renderWithProviders(createElement(ChatWindow), { locale: 'en' });

    expect(screen.getByRole('textbox')).toHaveValue('');
    expect(takePendingChatText('user-1')).toBe('Customer inquiry');
  });

  it.each([STAFF_GROUP_SESSION_ID, 'staff-dm:admin-1:admin-2'])(
    'never puts pending text into staff-only session %s',
    (sessionId) => {
      setPendingChatText('Customer inquiry', 'user-1');
      vi.mocked(useChatContext).mockReturnValue(
        baseChatContext({ currentSession: makeSession(sessionId) }) as never,
      );

      renderWithProviders(createElement(ChatWindow), { locale: 'en' });

      expect(screen.getByRole('textbox')).toHaveValue('');
      expect(takePendingChatText('user-1')).toBe('Customer inquiry');
    },
  );
});

describe('sitemap second-hand entries', () => {
  it('includes /second-hand and every listForSitemap() listing', async () => {
    const updatedAt = new Date('2026-12-30T10:00:00.000Z');
    mockListForSitemap.mockResolvedValueOnce([
      { slug: 'iphone-15-abcdef', updatedAt },
    ]);

    let xml = '';
    const res = {
      setHeader: vi.fn(),
      write: vi.fn((chunk: string) => {
        xml += chunk;
      }),
      end: vi.fn(),
    };

    await sitemapGssp({ res } as unknown as GetServerSidePropsContext);

    expect(xml).toContain('/second-hand</loc>');
    expect(xml).toContain('/second-hand/iphone-15-abcdef</loc>');
    expect(xml).toContain(`<lastmod>${updatedAt.toISOString()}</lastmod>`);
  });
});
