// @vitest-environment jsdom

import { HELPER_NEEDS_APPROVAL } from '@/lib/roles';
import { useAdminBadgeCounts } from '@/pages/components/admin/AdminBadgesContext';
import AdminLayout from '@/pages/components/admin/AdminLayout';
import { reportHelperRefusal } from '@/pages/lib/helperRefusal';
import { useUserContext } from '@/pages/lib/UserContext';
import useAdminBadges from '@/pages/lib/hooks/useAdminBadges';
import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { createElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from './helpers/renderWithProviders';

const routerState = vi.hoisted(() => ({
  pathname: '/admin',
  replace: vi.fn(),
}));
const screenState = vi.hoisted(() => ({ isDesktop: true }));

vi.mock('next/router', () => ({
  useRouter: () => ({
    pathname: routerState.pathname,
    asPath: routerState.pathname,
    query: {},
    locale: 'en',
    defaultLocale: 'ru',
    replace: routerState.replace,
    push: vi.fn(),
  }),
}));
vi.mock('@/pages/lib/UserContext', () => ({ useUserContext: vi.fn() }));
vi.mock('@/pages/lib/hooks/useAdminBadges', () => ({ default: vi.fn() }));
vi.mock('@/pages/components/NotificationBadge', () => ({
  default: (): null => null,
}));
vi.mock('@/pages/components/NotificationMenu', () => ({
  default: (): null => null,
}));
vi.mock('@/pages/components/admin/AdminLanguageSelect', () => ({
  default: () => createElement('div', { 'data-testid': 'lang' }),
}));
vi.mock('@mui/material', async (orig) => ({
  ...(await orig<typeof import('@mui/material')>()),
  useMediaQuery: () => screenState.isDesktop,
}));

const renderAs = (grade: string, pathname = '/admin') => {
  routerState.pathname = pathname;
  vi.mocked(useUserContext).mockReturnValue({
    user: { id: 'u', name: 'Aman', grade },
    isLoading: false,
  } as never);
  return renderWithProviders(
    createElement(AdminLayout, { titleKey: 'prices' }),
  );
};

describe('AdminLayout', () => {
  beforeEach(() => {
    screenState.isDesktop = true;
    routerState.replace.mockClear();
    vi.mocked(useAdminBadges).mockReturnValue({
      orders: 3,
      approvals: 7,
      chat: 0,
      prices: 120,
    });
  });

  it('limits the content width unless the page asks for the full width', () => {
    const contentStyle = () =>
      getComputedStyle(screen.getByRole('main').firstElementChild!);
    const { unmount } = renderAs('ADMIN');
    expect(contentStyle().maxWidth).toBe('1400px');
    unmount();

    renderWithProviders(
      createElement(AdminLayout, { titleKey: 'prices', fullWidth: true }),
    );
    expect(contentStyle().maxWidth).toBe('none');
  });

  it('shows an ADMIN only Connected AI apps in the System group', () => {
    const { unmount } = renderAs('SUPERUSER');
    expect(screen.getByText('System')).toBeTruthy();
    expect(screen.getByText('Admin Activity')).toBeTruthy();
    unmount();
    renderAs('ADMIN');
    expect(screen.getByText('System')).toBeTruthy();
    expect(screen.getByText('Connected AI apps')).toBeTruthy();
    expect(screen.queryByText('Admin Activity')).toBeNull();
    expect(screen.queryByText('Server Logs')).toBeNull();
  });

  it('lets a Helper in, labelled Helper, with the Admin menu but no AI apps', () => {
    renderAs('HELPER');
    expect(routerState.replace).not.toHaveBeenCalled();
    expect(screen.getByText('Helper')).toBeTruthy();
    expect(screen.getByText('Analytics')).toBeTruthy();
    expect(screen.queryByText('Connected AI apps')).toBeNull();
    // The only page of the System group they may look at.
    expect(screen.getByText('Max settings')).toBeTruthy();
    expect(screen.queryByText('Admin Activity')).toBeNull();
  });

  it.each(['ADMIN', 'SUPERUSER'])(
    'links %s to Approvals with a counter',
    (grade) => {
      renderAs(grade);
      const link = screen.getByRole('link', { name: /Approvals/ });
      expect(link.getAttribute('href')).toBe('/admin/approvals');
      expect(
        within(link).getByTestId('admin-badge-approvals').textContent,
      ).toBe('7');
    },
  );

  it('links a Helper to My suggestions, without a counter', () => {
    renderAs('HELPER');
    const link = screen.getByRole('link', { name: 'My suggestions' });
    expect(link.getAttribute('href')).toBe('/admin/approvals');
    expect(screen.queryByRole('link', { name: /Approvals/ })).toBeNull();
    expect(screen.queryByTestId('admin-badge-approvals')).toBeNull();
  });

  it('hands the counters to the page content', () => {
    const Probe = () =>
      createElement('p', null, `waiting ${useAdminBadgeCounts().approvals}`);
    vi.mocked(useUserContext).mockReturnValue({
      user: { id: 'u', name: 'Aman', grade: 'ADMIN' },
      isLoading: false,
    } as never);
    renderWithProviders(
      createElement(AdminLayout, { titleKey: 'prices' }, createElement(Probe)),
    );
    expect(screen.getByText('waiting 7')).toBeTruthy();
  });

  it('tells only a Helper that the panel is view only', () => {
    const { unmount } = renderAs('HELPER');
    expect(screen.getByTestId('helper-view-only-hint').textContent).toBe(
      'Helper: products, prices, categories and brands need approval. The rest is view only.',
    );
    unmount();
    renderAs('ADMIN');
    expect(screen.queryByTestId('helper-view-only-hint')).toBeNull();
  });

  it('does not call My suggestions view only', () => {
    renderAs('HELPER', '/admin/approvals');
    expect(screen.queryByTestId('helper-view-only-hint')).toBeNull();
  });

  it('warns when the server refuses a change, over an open dialog too', () => {
    renderAs('HELPER');
    expect(screen.queryByRole('alert')).toBeNull();
    act(() => {
      reportHelperRefusal({ success: false, code: HELPER_NEEDS_APPROVAL });
    });
    const alert = screen.getByRole('alert');
    expect(alert.textContent).toContain(
      'This change needs approval and was not saved.',
    );
    // Portalled out of the page, which an open dialog hides.
    expect(screen.getByRole('main').contains(alert)).toBe(false);
    fireEvent.click(within(alert).getByRole('button'));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('sends a customer back to the shop', () => {
    renderAs('FREE');
    expect(routerState.replace).toHaveBeenCalledWith('/');
  });

  it('titles the first group Main and puts Prices 4th, AI apps in System', () => {
    renderAs('SUPERUSER');
    expect(screen.getByText('Main')).toBeTruthy();
    const labels = Array.from(
      document.querySelectorAll('nav li, nav a, nav [role=button]'),
    ).map((e) => e.textContent ?? '');
    const idx = (label: RegExp) => labels.findIndex((l) => label.test(l));
    expect(idx(/^Prices/)).toBeLessThan(idx(/^Products/));
    expect(idx(/^Prices/)).toBeGreaterThan(idx(/^Chat/));
    expect(idx(/Connected AI apps/)).toBeGreaterThan(idx(/^System/));
  });

  it('Products only toggles Edit / Not shown, open on a sub-page', () => {
    const { unmount } = renderAs('ADMIN', '/admin/orders');
    const products = screen.getByRole('button', { name: /Products/ });
    expect(products.getAttribute('href')).toBeNull();
    expect(screen.queryByText('Edit products')).toBeNull();
    fireEvent.click(products);
    expect(screen.getByText('Edit products')).toBeTruthy();
    unmount();
    renderAs('ADMIN', '/admin/products/edit');
    expect(screen.getByText('Edit products')).toBeTruthy();
  });

  it('shows Bulk edit to a superuser only', () => {
    const { unmount } = renderAs('ADMIN', '/admin/products/edit');
    expect(screen.queryByText('Bulk edit')).toBeNull();
    unmount();
    renderAs('SUPERUSER', '/admin/bulk-edit');
    expect(screen.getByText('Bulk edit')).toBeTruthy();
  });

  it('shows badges only when their count is above zero', () => {
    renderAs('ADMIN');
    expect(screen.getByTestId('admin-badge-orders').textContent).toBe('3');
    expect(screen.getByTestId('admin-badge-prices').textContent).toBe('99+');
    expect(screen.queryByTestId('admin-badge-chat')).toBeNull();
  });

  it('repeats the stale-price count on Update prices, keeping it on Prices', () => {
    renderAs('ADMIN', '/admin/prices/sheet');
    expect(screen.getByTestId('admin-badge-prices').textContent).toBe('99+');
    const sub = screen.getByTestId('admin-subbadge-prices');
    expect(sub.textContent).toBe('99+');
    expect(sub.closest('a')?.getAttribute('href')).toBe('/admin/prices/update');
  });

  it('shows no sub-page badge when no price is stale', () => {
    vi.mocked(useAdminBadges).mockReturnValue({
      orders: 0,
      approvals: 0,
      chat: 0,
      prices: 0,
    });
    renderAs('ADMIN', '/admin/prices/update');
    expect(screen.queryByTestId('admin-subbadge-prices')).toBeNull();
  });

  it('expands Prices children only inside /admin/prices/*', () => {
    const { unmount } = renderAs('ADMIN', '/admin/orders');
    expect(screen.queryByText('Update prices')).toBeNull();
    unmount();
    renderAs('ADMIN', '/admin/prices/update');
    expect(screen.getByText('Update prices')).toBeTruthy();
    expect(screen.getByText('Price sheet')).toBeTruthy();
  });

  it('Prices only toggles its children and does not link anywhere', () => {
    renderAs('ADMIN', '/admin/orders');
    const prices = screen.getByRole('button', { name: /Prices/ });
    expect(prices?.getAttribute('href')).toBeNull();
    expect(screen.queryByText('Update prices')).toBeNull();
    fireEvent.click(prices as Element);
    expect(screen.getByText('Update prices')).toBeTruthy();
    fireEvent.click(prices as Element);
    expect(prices?.getAttribute('aria-expanded')).toBe('false');
  });

  it('lists Colors as its own link right below Brands', () => {
    renderAs('ADMIN', '/admin/colors');
    const links = Array.from(document.querySelectorAll('nav a'));
    const hrefs = links.map((a) => a.getAttribute('href'));
    expect(hrefs.indexOf('/admin/colors')).toBe(
      hrefs.indexOf('/admin/brands') + 1,
    );
    // Prices stays closed: Colors is no longer one of its sub-pages.
    expect(screen.queryByText('Update prices')).toBeNull();
  });

  it('shows the page title in the top header and links the profile', () => {
    renderAs('ADMIN');
    expect(
      screen.getByRole('heading', { level: 1 }).closest('header'),
    ).toBeTruthy();
    expect(screen.getByLabelText('Account').getAttribute('href')).toBe('/user');
    expect(screen.getByLabelText('Store').getAttribute('href')).toBe('/');
    // The Store switch sits right before the profile, like in the shop header.
    const order = Array.from(document.querySelectorAll('header a')).map((a) =>
      a.getAttribute('aria-label'),
    );
    expect(order.indexOf('Store')).toBeGreaterThan(-1);
    expect(order.indexOf('Store')).toBeLessThan(order.indexOf('Account'));
  });

  it.each([
    ['/admin/chat', 'Chat'],
    ['/admin/prices/update', 'Update prices'],
  ])(
    'closes the phone menu on a tap on the current page (%s)',
    async (pathname, label) => {
      screenState.isDesktop = false;
      renderAs('ADMIN', pathname);
      fireEvent.click(screen.getByLabelText('Open menu'));
      const menu = screen.getByRole('presentation');
      fireEvent.click(
        within(menu).getByRole('link', { name: new RegExp(label) }),
      );
      await waitFor(() =>
        expect(screen.queryByRole('presentation')).toBeNull(),
      );
    },
  );

  it('has the language selector and no shop footer or chat bubble', () => {
    renderAs('ADMIN');
    expect(screen.getByTestId('lang')).toBeTruthy();
    expect(screen.queryByLabelText(/chat/i)).toBeNull();
  });
});
