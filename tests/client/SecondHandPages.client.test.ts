// @vitest-environment jsdom

import enMessages from '@/i18n/en.json';
import type {
  SecondHandCard as SecondHandCardItem,
  SecondHandFilters as SecondHandFiltersType,
  SecondHandItem,
} from '@/lib/secondHand/types';
import { BUSINESS_NAME, SUPPORT_PHONES } from '@/pages/lib/constants';
import { fireEvent, render, screen } from '@testing-library/react';
import type { GetServerSidePropsContext } from 'next';
import { NextIntlClientProvider } from 'next-intl';
import mockRouter from 'next-router-mock';
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import SecondHandCard from '@/pages/components/secondHand/SecondHandCard';
import SecondHandFilters from '@/pages/components/secondHand/SecondHandFilters';
import SecondHandItemPage, {
  getServerSideProps as getItemServerSideProps,
} from '@/pages/second-hand/[slug].page';
import SecondHandListPage, {
  getServerSideProps as getListServerSideProps,
} from '@/pages/second-hand/index.page';

const {
  mockOpenChat,
  mockSetPendingChatText,
  mockParseFilters,
  mockListVisible,
  mockListBrandsInUse,
  mockGetVisibleBySlug,
  mockUserState,
  mockPlatformState,
} = vi.hoisted(() => ({
  mockOpenChat: vi.fn(),
  mockSetPendingChatText: vi.fn(),
  mockParseFilters: vi.fn(),
  mockListVisible: vi.fn(),
  mockListBrandsInUse: vi.fn(),
  mockGetVisibleBySlug: vi.fn(),
  mockUserState: {
    user: undefined as { id?: string; grade?: string } | undefined,
  },
  mockPlatformState: { platform: 'web' as 'web' | 'mobile' },
}));

vi.mock('@/lib/secondHand/listings', () => ({
  parseFilters: mockParseFilters,
  listVisible: mockListVisible,
  listBrandsInUse: mockListBrandsInUse,
  getVisibleBySlug: mockGetVisibleBySlug,
}));

vi.mock('@/pages/lib/pendingChatText', () => ({
  setPendingChatText: mockSetPendingChatText,
  takePendingChatText: vi.fn(() => null),
}));

vi.mock('@/pages/components/secondHand/ShopSwitch', () => ({
  default: ({ active }: { active: string }) =>
    React.createElement('div', {
      'data-testid': 'shop-switch',
      'data-active': active,
    }),
}));

vi.mock('@/pages/components/Layout', () => ({
  default: ({ children }: { children: React.ReactNode }) =>
    React.createElement('div', { 'data-testid': 'layout' }, children),
}));

vi.mock('@/pages/lib/PlatformContext', () => ({
  usePlatform: () => mockPlatformState.platform,
}));

vi.mock('@/pages/lib/UserContext', () => ({
  useUserContext: () => ({
    user: mockUserState.user,
    accessToken: '',
    isLoading: false,
  }),
}));

vi.mock('@/pages/lib/NetworkContext', () => ({
  useNetworkContext: () => ({ network: 'fast', setNetwork: vi.fn() }),
}));

vi.mock('@/pages/lib/hooks/useOpenChat', () => ({
  useOpenChat: () => mockOpenChat,
}));

function renderWithIntl(node: React.ReactElement) {
  return render(
    // eslint-disable-next-line react/no-children-prop
    React.createElement(NextIntlClientProvider, {
      locale: 'en',
      timeZone: 'Asia/Ashgabat',
      messages: enMessages,
      children: node,
    }),
  );
}

const privateCard: SecondHandCardItem = {
  slug: 'apple-iphone-13-a1b2c3',
  device: 'PHONE',
  brandName: 'Apple',
  model: 'iPhone 13',
  color: 'Midnight',
  priceTmt: 8500,
  imgUrl: 'iphone13.webp',
  condition: 'GOOD',
  seller: 'PRIVATE',
  sellerCity: 'Turkmenabat',
  storageGb: 128,
  batteryHealth: 87,
};

const privateItem: SecondHandItem = {
  ...privateCard,
  imgUrls: ['iphone13.webp', 'iphone13-back.webp'],
  repaired: 'never',
  waterDamage: 'none',
  defects: ['screenScratches'],
  included: ['box', 'cable'],
  note: 'Used carefully, <b>no html</b>',
  details: {
    storageGb: 128,
    batteryHealth: 87,
    screen: 'original',
    battery: 'original',
    biometrics: 'works',
    cameras: 'works',
  },
  warrantyDays: null,
  sellerName: 'Myrat',
  sellerPhone: '+99361234567',
  createdAt: '2026-12-10T10:00:00.000Z',
  isSold: false,
};

const xmobileItem: SecondHandItem = {
  slug: 'samsung-s23-ff1122',
  device: 'PHONE',
  brandName: 'Samsung',
  model: 'Galaxy S23',
  color: 'Black',
  priceTmt: 11200,
  imgUrl: 's23.webp',
  imgUrls: ['s23.webp'],
  condition: 'EXCELLENT',
  seller: 'XMOBILE',
  sellerCity: null,
  storageGb: 256,
  batteryHealth: 94,
  repaired: 'never',
  waterDamage: 'none',
  defects: [],
  included: ['box', 'charger'],
  note: null,
  details: {
    storageGb: 256,
    batteryHealth: 94,
    screen: 'original',
    battery: 'original',
    biometrics: 'works',
    cameras: 'works',
  },
  warrantyDays: 30,
  sellerName: null,
  sellerPhone: null,
  createdAt: '2026-12-11T10:00:00.000Z',
  isSold: false,
};

beforeEach(() => {
  vi.clearAllMocks();
  mockUserState.user = undefined;
  mockPlatformState.platform = 'web';
});

describe('SecondHandCard', () => {
  it('renders a private card as a link with private label, city, specs and no cart/favorite buttons', () => {
    renderWithIntl(React.createElement(SecondHandCard, { item: privateCard }));

    const link = screen.getByRole('link');
    expect(link).toHaveAttribute('href', `/second-hand/${privateCard.slug}`);

    const img = screen.getByRole('img', { name: 'Apple iPhone 13' });
    expect(img).toHaveAttribute('src', '/media/product/bad/iphone13.webp');
    expect(img).toHaveAttribute('loading', 'lazy');

    expect(screen.getByText('Apple iPhone 13')).toBeInTheDocument();
    expect(screen.getByText('128 GB · Battery 87%')).toBeInTheDocument();
    expect(screen.getByText('Good')).toBeInTheDocument();
    expect(screen.getByText(/8500/)).toBeInTheDocument();
    expect(
      screen.getByText('Private seller · Turkmenabat'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('renders an xmobile card with Sold by xmobile label', () => {
    renderWithIntl(
      React.createElement(SecondHandCard, {
        item: {
          ...privateCard,
          slug: 'samsung-s23-ff1122',
          seller: 'XMOBILE',
          sellerCity: null,
        },
      }),
    );

    expect(screen.getByText('Sold by xmobile')).toBeInTheDocument();
    expect(screen.queryByText(/Private seller/)).not.toBeInTheDocument();
  });
});

describe('SecondHandItemPage', () => {
  it('shows private label, warning above call button, seller phone, details and plain-text note', () => {
    renderWithIntl(
      React.createElement(SecondHandItemPage, { item: privateItem }),
    );

    expect(screen.getByText('Private seller')).toBeInTheDocument();
    expect(screen.getByText('Myrat')).toBeInTheDocument();
    expect(screen.getByText('Turkmenabat')).toBeInTheDocument();

    const warningTitle = screen.getByText(enMessages.secondHandNotXmobileTitle);
    expect(warningTitle).toBeInTheDocument();
    expect(
      screen.getByText(enMessages.secondHandNotXmobileBody),
    ).toBeInTheDocument();

    const callLink = screen.getByRole('link', {
      name: new RegExp(enMessages.secondHandCallSeller),
    });
    expect(callLink).toHaveAttribute('href', 'tel:+99361234567');
    expect(callLink).toHaveTextContent('+99361234567');

    // Warning must sit above the call button in DOM order.
    expect(
      // eslint-disable-next-line no-bitwise
      warningTitle.compareDocumentPosition(callLink) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    expect(
      screen.queryByText(enMessages.secondHandSoldByXmobile),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText(enMessages.secondHandChat),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText(enMessages.nationwideDelivery),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText(enMessages.officialWarranty),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText(enMessages.cashOnDelivery),
    ).not.toBeInTheDocument();

    // Details, defects, included, plain-text note
    expect(screen.getByText('128 GB')).toBeInTheDocument();
    expect(screen.getByText('87%')).toBeInTheDocument();
    expect(screen.getByText('Never repaired')).toBeInTheDocument();
    expect(screen.getByText('Scratches on the screen')).toBeInTheDocument();
    expect(screen.getByText('Box')).toBeInTheDocument();
    expect(
      screen.getByText('Used carefully, <b>no html</b>'),
    ).toBeInTheDocument();
  });

  it('shows xmobile phone, warranty and chat on xmobile item, without private warning or report', () => {
    mockUserState.user = { id: 'cust-1', grade: 'FREE' };
    renderWithIntl(
      React.createElement(SecondHandItemPage, { item: xmobileItem }),
    );

    expect(
      screen.getByText(enMessages.secondHandSoldByXmobile),
    ).toBeInTheDocument();
    expect(screen.getByText('xmobile warranty: 30 days')).toBeInTheDocument();

    const callLink = screen.getByRole('link', {
      name: new RegExp(enMessages.secondHandCallXmobile),
    });
    expect(callLink).toHaveAttribute('href', `tel:${SUPPORT_PHONES[0].dial}`);
    expect(callLink).toHaveTextContent(SUPPORT_PHONES[0].display);

    const chatButton = screen.getByRole('button', {
      name: enMessages.secondHandChat,
    });
    expect(chatButton).toBeInTheDocument();

    expect(
      screen.queryByText(enMessages.secondHandPrivateSeller),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText(enMessages.secondHandNotXmobileTitle),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: enMessages.secondHandReport }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByText(enMessages.secondHandNoDefects),
    ).toBeInTheDocument();

    fireEvent.click(chatButton);
    expect(mockSetPendingChatText).toHaveBeenCalledWith(
      `Is this still available? Samsung Galaxy S23 ${window.location.origin}/second-hand/${xmobileItem.slug}`,
      'cust-1',
    );
    expect(mockOpenChat).toHaveBeenCalledTimes(1);
  });

  it('hides all contacts when item is sold', () => {
    renderWithIntl(
      React.createElement(SecondHandItemPage, {
        item: {
          ...privateItem,
          isSold: true,
          sellerName: null,
          sellerPhone: null,
        },
      }),
    );

    expect(screen.getByText(enMessages.secondHandSold)).toBeInTheDocument();
    expect(screen.getByText(enMessages.secondHandSoldText)).toBeInTheDocument();
    expect(
      screen.queryByRole('link', {
        name: new RegExp(enMessages.secondHandCallSeller),
      }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('link', {
        name: new RegExp(enMessages.secondHandCallXmobile),
      }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: enMessages.secondHandReport }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: enMessages.secondHandChat }),
    ).not.toBeInTheDocument();
  });

  it('sets pending chat text and opens chat when Report ad is clicked by a signed-in customer', () => {
    mockUserState.user = { id: 'cust-1', grade: 'FREE' };
    renderWithIntl(
      React.createElement(SecondHandItemPage, { item: privateItem }),
    );

    fireEvent.click(
      screen.getByRole('button', { name: enMessages.secondHandReport }),
    );

    expect(mockSetPendingChatText).toHaveBeenCalledWith(
      `I want to report this ad: Apple iPhone 13 ${window.location.origin}/second-hand/${privateItem.slug}`,
      'cust-1',
    );
    expect(mockOpenChat).toHaveBeenCalledTimes(1);
  });

  it('opens chat without setting pending text when a guest clicks Ask in chat or Report ad', () => {
    mockUserState.user = undefined;
    const { unmount } = renderWithIntl(
      React.createElement(SecondHandItemPage, { item: xmobileItem }),
    );

    fireEvent.click(
      screen.getByRole('button', { name: enMessages.secondHandChat }),
    );
    expect(mockSetPendingChatText).not.toHaveBeenCalled();
    expect(mockOpenChat).toHaveBeenCalledTimes(1);
    unmount();

    mockOpenChat.mockClear();
    renderWithIntl(
      React.createElement(SecondHandItemPage, { item: privateItem }),
    );
    fireEvent.click(
      screen.getByRole('button', { name: enMessages.secondHandReport }),
    );
    expect(mockSetPendingChatText).not.toHaveBeenCalled();
    expect(mockOpenChat).toHaveBeenCalledTimes(1);
  });

  it('hides chat and report buttons for staff/helpers who can view admin panel', () => {
    mockUserState.user = { grade: 'ADMIN' };
    const { unmount } = renderWithIntl(
      React.createElement(SecondHandItemPage, { item: privateItem }),
    );
    expect(
      screen.queryByRole('button', { name: enMessages.secondHandReport }),
    ).not.toBeInTheDocument();
    unmount();

    mockUserState.user = { grade: 'HELPER' };
    renderWithIntl(
      React.createElement(SecondHandItemPage, { item: xmobileItem }),
    );
    expect(
      screen.queryByRole('button', { name: enMessages.secondHandChat }),
    ).not.toBeInTheDocument();
  });
});

describe('SecondHandFilters & SecondHandListPage', () => {
  it('resets page and preserves other filters when a filter changes', () => {
    const pushSpy = vi.spyOn(mockRouter, 'push');
    const filters: SecondHandFiltersType = {
      device: 'PHONE',
      brandId: 'brand-1',
      condition: 'GOOD',
      seller: 'PRIVATE',
      minPrice: 1000,
      maxPrice: 9000,
      sort: 'cheap',
      page: 3,
    };

    renderWithIntl(
      React.createElement(SecondHandFilters, {
        filters,
        brands: [
          { id: 'brand-1', name: 'Apple' },
          { id: 'brand-2', name: 'Samsung' },
        ],
      }),
    );

    fireEvent.change(screen.getByLabelText(enMessages.secondHandCondition), {
      target: { value: 'EXCELLENT' },
    });

    expect(pushSpy).toHaveBeenCalledWith({
      pathname: '/second-hand',
      query: {
        device: 'PHONE',
        brandId: 'brand-1',
        condition: 'EXCELLENT',
        seller: 'PRIVATE',
        minPrice: '1000',
        maxPrice: '9000',
        sort: 'cheap',
      },
    });
  });

  it('keeps typed prices when blurring into a chip tap or select change', () => {
    const pushSpy = vi.spyOn(mockRouter, 'push');
    const filters: SecondHandFiltersType = {
      sort: 'newest',
      page: 2,
    };

    renderWithIntl(
      React.createElement(SecondHandFilters, {
        filters,
        brands: [{ id: 'brand-1', name: 'Apple' }],
      }),
    );

    const minInput = screen.getByLabelText(enMessages.secondHandPriceFrom);
    const maxInput = screen.getByLabelText(enMessages.secondHandPriceTo);

    fireEvent.change(minInput, { target: { value: '2500' } });
    fireEvent.change(maxInput, { target: { value: '8000' } });
    fireEvent.blur(maxInput);
    fireEvent.click(
      screen.getByRole('button', { name: enMessages.secondHandDevice_PHONE }),
    );

    expect(pushSpy).toHaveBeenLastCalledWith({
      pathname: '/second-hand',
      query: {
        device: 'PHONE',
        minPrice: '2500',
        maxPrice: '8000',
      },
    });

    fireEvent.change(minInput, { target: { value: '3000' } });
    fireEvent.blur(minInput);
    fireEvent.change(screen.getByLabelText(enMessages.secondHandSeller), {
      target: { value: 'PRIVATE' },
    });

    expect(pushSpy).toHaveBeenLastCalledWith({
      pathname: '/second-hand',
      query: {
        seller: 'PRIVATE',
        minPrice: '3000',
        maxPrice: '8000',
      },
    });
  });

  it('on mobile collapses detail filters behind a toggle with active count badge and stays open on change', () => {
    mockPlatformState.platform = 'mobile';
    const pushSpy = vi.spyOn(mockRouter, 'push');
    const initialFilters: SecondHandFiltersType = {
      device: 'PHONE',
      brandId: 'brand-1',
      minPrice: 1000,
      maxPrice: 5000,
      sort: 'cheap',
      page: 1,
    };

    const { rerender } = renderWithIntl(
      React.createElement(SecondHandFilters, {
        filters: initialFilters,
        brands: [
          { id: 'brand-1', name: 'Apple' },
          { id: 'brand-2', name: 'Samsung' },
        ],
      }),
    );

    const chipGroup = screen.getByRole('group', {
      name: enMessages.secondHandDevice,
    });
    expect(chipGroup.className).toContain('flex-nowrap');
    expect(chipGroup.className).toContain('overflow-x-auto');

    // Closed initially even though brand + price are set; badge counts brand + price = 2.
    const toggle = screen.getByRole('button', {
      name: new RegExp(enMessages.filters),
    });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(toggle).toHaveAttribute('aria-controls', 'sh-mobile-filters-panel');
    expect(toggle).toHaveTextContent('2');

    expect(screen.getByLabelText(enMessages.sortBy)).toBeInTheDocument();
    expect(screen.queryByLabelText(enMessages.brand)).not.toBeInTheDocument();
    expect(
      screen.queryByLabelText(enMessages.secondHandCondition),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByLabelText(enMessages.secondHandSeller),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByLabelText(enMessages.secondHandPriceFrom),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: enMessages.secondHandClearFilters }),
    ).toHaveAttribute('href', '/second-hand');

    // Tap to open; panel stays open when changing values and receiving new filters props.
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByLabelText(enMessages.brand)).toBeInTheDocument();
    expect(
      screen.getByLabelText(enMessages.secondHandCondition),
    ).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(enMessages.secondHandCondition), {
      target: { value: 'GOOD' },
    });
    expect(pushSpy).toHaveBeenLastCalledWith({
      pathname: '/second-hand',
      query: {
        device: 'PHONE',
        brandId: 'brand-1',
        condition: 'GOOD',
        minPrice: '1000',
        maxPrice: '5000',
        sort: 'cheap',
      },
    });

    rerender(
      // eslint-disable-next-line react/no-children-prop
      React.createElement(NextIntlClientProvider, {
        locale: 'en',
        timeZone: 'Asia/Ashgabat',
        messages: enMessages,
        children: React.createElement(SecondHandFilters, {
          filters: { ...initialFilters, condition: 'GOOD' },
          brands: [
            { id: 'brand-1', name: 'Apple' },
            { id: 'brand-2', name: 'Samsung' },
          ],
        }),
      }),
    );

    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(toggle).toHaveTextContent('3');
    expect(
      screen.getByLabelText(enMessages.secondHandCondition),
    ).toBeInTheDocument();
  });

  it('on mobile hides the badge when only device or sort is set, and on web shows all controls open', () => {
    mockPlatformState.platform = 'mobile';
    const { unmount } = renderWithIntl(
      React.createElement(SecondHandFilters, {
        filters: { device: 'PHONE', sort: 'cheap', page: 1 },
        brands: [{ id: 'brand-1', name: 'Apple' }],
      }),
    );

    const toggle = screen.getByRole('button', {
      name: new RegExp(enMessages.filters),
    });
    expect(toggle.textContent).toBe(enMessages.filters);
    expect(
      screen.getByRole('link', { name: enMessages.secondHandClearFilters }),
    ).toBeInTheDocument();
    unmount();

    mockPlatformState.platform = 'web';
    renderWithIntl(
      React.createElement(SecondHandFilters, {
        filters: { sort: 'newest', page: 1 },
        brands: [{ id: 'brand-1', name: 'Apple' }],
      }),
    );
    expect(
      screen.queryByRole('button', { name: new RegExp(enMessages.filters) }),
    ).not.toBeInTheDocument();
    expect(screen.getByLabelText(enMessages.brand)).toBeInTheDocument();
    expect(
      screen.getByLabelText(enMessages.secondHandCondition),
    ).toBeInTheDocument();
    expect(
      screen.getByLabelText(enMessages.secondHandPriceFrom),
    ).toBeInTheDocument();
  });

  it('shows notice, mobile ShopSwitch, and filter-preserving Previous/Next links', () => {
    mockPlatformState.platform = 'mobile';
    const filters: SecondHandFiltersType = {
      device: 'PHONE',
      seller: 'PRIVATE',
      sort: 'cheap',
      page: 2,
    };

    renderWithIntl(
      React.createElement(SecondHandListPage, {
        items: [privateCard],
        total: 60,
        pageCount: 3,
        filters,
        brands: [{ id: 'b1', name: 'Apple' }],
      }),
    );

    expect(screen.getByTestId('shop-switch')).toHaveAttribute(
      'data-active',
      'secondHand',
    );
    expect(
      screen.getByText(enMessages.secondHandListNotice),
    ).toBeInTheDocument();

    const prevLink = screen.getByRole('link', {
      name: enMessages.secondHandPrevPage,
    });
    expect(prevLink).toHaveAttribute(
      'href',
      '/second-hand?device=PHONE&seller=PRIVATE&sort=cheap',
    );

    const nextLink = screen.getByRole('link', {
      name: enMessages.secondHandNextPage,
    });
    expect(nextLink).toHaveAttribute(
      'href',
      '/second-hand?device=PHONE&seller=PRIVATE&sort=cheap&page=3',
    );
  });

  it('shows empty state with a clear-filters link when there are no items', () => {
    renderWithIntl(
      React.createElement(SecondHandListPage, {
        items: [],
        total: 0,
        pageCount: 0,
        filters: { device: 'CONSOLE', sort: 'newest', page: 1 },
        brands: [],
      }),
    );

    expect(screen.getByText(enMessages.secondHandEmpty)).toBeInTheDocument();
    const clearLinks = screen.getAllByRole('link', {
      name: enMessages.secondHandClearFilters,
    });
    expect(
      clearLinks.some((el) => el.getAttribute('href') === '/second-hand'),
    ).toBe(true);
  });
});

describe('SSR getServerSideProps', () => {
  it('sets noIndex only when list query is non-empty and omits JSON-LD', async () => {
    mockParseFilters.mockReturnValue({ sort: 'newest', page: 1 });
    mockListVisible.mockResolvedValue({
      items: [privateCard],
      total: 1,
      pageCount: 1,
    });
    mockListBrandsInUse.mockResolvedValue([{ id: 'b1', name: 'Apple' }]);

    const cleanRes = (await getListServerSideProps({
      locale: 'en',
      query: {},
    } as unknown as GetServerSidePropsContext)) as {
      props: { seoData: Record<string, unknown> };
    };
    expect(cleanRes.props.seoData.noIndex).toBe(false);
    expect(cleanRes.props.seoData.productJsonLd).toBeUndefined();

    const filteredRes = (await getListServerSideProps({
      locale: 'en',
      query: { device: 'PHONE' },
    } as unknown as GetServerSidePropsContext)) as {
      props: { seoData: Record<string, unknown> };
    };
    expect(filteredRes.props.seoData.noIndex).toBe(true);
  });

  it('returns notFound when item slug is missing and builds title without JSON-LD', async () => {
    mockGetVisibleBySlug.mockResolvedValueOnce(null);
    const missing = await getItemServerSideProps({
      locale: 'en',
      params: { slug: 'does-not-exist' },
    } as unknown as GetServerSidePropsContext);
    expect(missing).toEqual({ notFound: true });

    mockGetVisibleBySlug.mockResolvedValueOnce(privateItem);
    const found = (await getItemServerSideProps({
      locale: 'en',
      params: { slug: privateItem.slug },
    } as unknown as GetServerSidePropsContext)) as {
      props: { seoData: Record<string, unknown> };
    };
    expect(found.props.seoData.title).toBe(
      `Apple iPhone 13 | ${BUSINESS_NAME}`,
    );
    expect(found.props.seoData.productJsonLd).toBeUndefined();
    expect(found.props.seoData.breadcrumbJsonLd).toBeUndefined();
  });
});
