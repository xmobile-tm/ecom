// @vitest-environment jsdom

import AdminBannersPage from '@/pages/admin/banners.page';
import AddEditBannerDialog from '@/pages/components/AddEditBannerDialog';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from './helpers/renderWithProviders';

const mocks = vi.hoisted(() => ({
  deleteBanner: vi.fn(),
  fetchAllBanners: vi.fn(),
  user: { grade: 'ADMIN' },
}));

vi.mock('next/router', () => ({ useRouter: () => ({ locale: 'en' }) }));
vi.mock('@/pages/components/admin/AdminLayout', () => ({
  default: ({ children }: { children: ReactNode }) => children,
}));
vi.mock('@/pages/components/admin/adminServerSideProps', () => ({
  adminServerSideProps: () => vi.fn(),
}));
vi.mock('@/pages/lib/apis', () => ({
  deleteBanner: mocks.deleteBanner,
  fetchAllBanners: mocks.fetchAllBanners,
  fetchProducts: vi.fn(),
}));
vi.mock('@/pages/lib/CategoryContext', () => {
  const cat = (id: string, name: string, children: unknown[] = []) => ({
    id,
    name,
    successorCategories: children,
  });
  const categories = [
    cat('1', 'Phones', [cat('2', 'Samsung')]),
    cat('3', 'Tablets', [cat('4', 'Samsung')]),
  ];
  return { useCategoryContext: () => ({ categories }) };
});
vi.mock('@/pages/lib/UserContext', () => {
  const value = {
    user: mocks.user,
    accessToken: 'token',
    isLoading: false,
  };
  return { useUserContext: () => value };
});

const banner = (id: string, fields: object) => ({
  id,
  imgUrls: { default: 'a.jpg' },
  redirectType: null as null,
  redirectId: null as null,
  redirectUrl: null as null,
  isActive: true,
  sortOrder: 1,
  startsAt: null as string | null,
  endsAt: null as string | null,
  createdAt: '',
  updatedAt: '',
  ...fields,
});

afterEach(() => {
  vi.restoreAllMocks();
  mocks.user.grade = 'ADMIN';
});

describe('banner dialog category link', () => {
  it('lists same-named categories with their parent and unique keys', async () => {
    const error = vi.spyOn(console, 'error');
    renderWithProviders(
      createElement(AddEditBannerDialog, {
        handleClose: vi.fn(),
        onSuccess: vi.fn(),
        banner: banner('b', { redirectType: 'CATEGORY' }),
      }),
    );
    fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Category' }));

    expect(
      (await screen.findAllByRole('option')).map((o) => o.textContent),
    ).toEqual([
      'Phones',
      '- Samsung (Phones)',
      'Tablets',
      '- Samsung (Tablets)',
    ]);
    expect(error.mock.calls.flat().join(' ')).not.toContain('same key');
  });
});

describe('banner list status chip', () => {
  it('tells scheduled and expired banners apart from active ones', async () => {
    const past = new Date(Date.now() - 86_400_000).toISOString();
    const future = new Date(Date.now() + 86_400_000).toISOString();
    mocks.fetchAllBanners.mockResolvedValue([
      banner('live', { startsAt: past, endsAt: future }),
      banner('later', { startsAt: future }),
      banner('over', { endsAt: past }),
      banner('off', { isActive: false, endsAt: past }),
    ]);
    const { container } = renderWithProviders(createElement(AdminBannersPage));
    await screen.findByText('Scheduled');

    expect(
      Array.from(container.querySelectorAll('.MuiChip-root'), (c) => [
        c.textContent,
        c.className.match(/MuiChip-color(\w+)/)?.[1],
      ]),
    ).toEqual([
      ['Active', 'Success'],
      ['Scheduled', 'Info'],
      ['Expired', 'Warning'],
      ['Inactive', 'Default'],
    ]);
  });
});

describe('banner delete refused for a Helper', () => {
  it('adds no toast of its own to the shared refusal', async () => {
    mocks.fetchAllBanners.mockResolvedValue([banner('b', {})]);
    mocks.deleteBanner.mockRejectedValue(new Error('helperChangeRefused'));
    renderWithProviders(createElement(AdminBannersPage));

    fireEvent.click(
      (await screen.findByTestId('DeleteOutlinedIcon')).closest('button')!,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));

    await waitFor(() => expect(mocks.deleteBanner).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByText('helperChangeRefused')).toBeNull();
  });
});

describe('banner list write controls', () => {
  it.each([
    ['HELPER', 0],
    ['ADMIN', 1],
  ])('shows a %s the list with %i of each control', async (grade, count) => {
    mocks.user.grade = grade;
    mocks.fetchAllBanners.mockResolvedValue([banner('b', {})]);
    renderWithProviders(createElement(AdminBannersPage));
    await screen.findByText('Active');

    expect(
      screen.queryAllByRole('button', { name: 'Add Banner' }),
    ).toHaveLength(count);
    expect(screen.queryAllByTestId('EditOutlinedIcon')).toHaveLength(count);
    expect(screen.queryAllByTestId('DeleteOutlinedIcon')).toHaveLength(count);
  });
});
