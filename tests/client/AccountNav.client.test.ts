// @vitest-environment jsdom

import { useUserContext } from '@/pages/lib/UserContext';
import AccountNav from '@/pages/user/components/AccountNav';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import mockRouter from 'next-router-mock';
import { createElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from './helpers/renderWithProviders';

vi.mock('@/pages/lib/UserContext', () => ({
  useUserContext: vi.fn(),
}));

const renderAs = (grade: string) => {
  vi.mocked(useUserContext).mockReturnValue({
    user: { id: '1', name: 'Test User', grade },
    setUser: vi.fn(),
    accessToken: '',
    setAccessToken: vi.fn(),
    isLoading: false,
  } as never);
  renderWithProviders(createElement(AccountNav, { active: 'orders' }));
};

const row = (name: string) => screen.queryByRole('button', { name });

describe('account nav rail', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockRouter.setCurrentUrl('/user');
  });

  it('gives a Helper both My orders and Admin panel', async () => {
    renderAs('HELPER');

    // Only the orders row is highlighted as the current section.
    expect(row('My Orders')!.className).not.toBe(row('Admin panel')!.className);
    expect(row('Admin panel')!.className).toBe(
      row('Privacy Policy')!.className,
    );
    await userEvent.setup().click(row('My Orders')!);
    expect(mockRouter.pathname).toBe('/orders');
    await userEvent.setup().click(row('Admin panel')!);
    expect(mockRouter.pathname).toBe('/admin');
  });

  it('replaces My orders with Admin panel for staff', () => {
    renderAs('ADMIN');

    expect(row('Admin panel')).toBeTruthy();
    expect(row('My Orders')).toBeNull();
  });

  it('shows a customer no Admin panel', () => {
    renderAs('FREE');

    expect(row('My Orders')).toBeTruthy();
    expect(row('Admin panel')).toBeNull();
  });
});
