// @vitest-environment jsdom
/* eslint-disable import/first */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { countUnsentEditsMock, clearSheetDataMock } = vi.hoisted(() => ({
  countUnsentEditsMock: vi.fn<() => Promise<number>>(),
  clearSheetDataMock: vi.fn<() => Promise<void>>(),
}));

vi.mock('@/pages/admin/prices/sheet/store', () => ({
  countUnsentEdits: countUnsentEditsMock,
  clearSheetData: clearSheetDataMock,
}));

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string, values?: Record<string, unknown>) =>
    values ? `${key}:${JSON.stringify(values)}` : key,
}));

vi.mock('@/pages/lib/UserContext', () => ({
  useUserContext: () => ({
    user: {
      id: 'admin-1',
      name: 'Shop Admin',
      grade: 'ADMIN',
      phoneNumber: '+99361000000',
    },
    accessToken: 'token-1',
    setUser: vi.fn(),
    setAccessToken: vi.fn(),
  }),
}));

import {
  AUTH_REFRESH_COOKIE_NAME,
  LOCALE_COOKIE_NAME,
} from '@/pages/lib/constants';
import { clearSessionOnDevice } from '@/pages/lib/signOut';
import AccountNav from '@/pages/user/components/AccountNav';

describe('SignOut unsent price sheet edits', () => {
  beforeEach(() => {
    countUnsentEditsMock.mockReset();
    clearSheetDataMock.mockReset();
    clearSheetDataMock.mockResolvedValue(undefined);
  });

  it('shows warning in AccountNav sign-out dialog when unsent edits > 0', async () => {
    countUnsentEditsMock.mockResolvedValue(3);

    render(React.createElement(AccountNav, { active: 'account' }));
    fireEvent.click(screen.getByText('signout'));

    await waitFor(() => {
      expect(
        screen.getByText('priceSheetSignOutWarning:{"count":3}'),
      ).toBeInTheDocument();
    });
    expect(screen.getByRole('alert')).toHaveTextContent(
      'priceSheetSignOutWarning:{"count":3}',
    );
  });

  it('does not show warning in AccountNav sign-out dialog when unsent edits is 0', async () => {
    countUnsentEditsMock.mockResolvedValue(0);

    render(React.createElement(AccountNav, { active: 'account' }));
    fireEvent.click(screen.getByText('signout'));

    await waitFor(() => {
      expect(countUnsentEditsMock).toHaveBeenCalledTimes(1);
    });
    expect(screen.getByText('signOutVerify')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('clearSessionOnDevice calls clearSheetData after deleting cookies', async () => {
    let cookiesAtClear = '';
    clearSheetDataMock.mockImplementation(async () => {
      cookiesAtClear = document.cookie;
    });

    document.cookie = `${AUTH_REFRESH_COOKIE_NAME}=abc; path=/`;
    document.cookie = `${LOCALE_COOKIE_NAME}=ru; path=/`;
    await clearSessionOnDevice();

    expect(clearSheetDataMock).toHaveBeenCalledTimes(1);
    expect(cookiesAtClear).not.toContain(`${AUTH_REFRESH_COOKIE_NAME}=abc`);
    expect(cookiesAtClear).not.toContain(`${LOCALE_COOKIE_NAME}=ru`);
  });
});
