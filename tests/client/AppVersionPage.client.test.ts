// @vitest-environment jsdom

import AppVersionAdminPage from '@/pages/admin/app-version.page';
import { useFetchWithCreds } from '@/pages/lib/fetch';
import { useUserContext } from '@/pages/lib/UserContext';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { createElement, ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from './helpers/renderWithProviders';

vi.mock('@/pages/lib/UserContext', () => ({ useUserContext: vi.fn() }));
vi.mock('@/pages/lib/fetch', () => ({ useFetchWithCreds: vi.fn() }));
vi.mock('next/router', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@/pages/components/admin/AdminLayout', () => ({
  default: ({ children }: { children: ReactNode }) => children,
}));
vi.mock('@/pages/components/admin/adminServerSideProps', () => ({
  adminServerSideProps: vi.fn(),
}));

const fetchWithCreds = vi.fn();

beforeEach(() => {
  vi.mocked(useUserContext).mockReturnValue({
    user: { id: 'u1', grade: 'SUPERUSER' },
    accessToken: 'token',
    isLoading: false,
  } as never);
  fetchWithCreds.mockReset().mockResolvedValue({ success: true });
  vi.mocked(useFetchWithCreds).mockReturnValue(fetchWithCreds as never);
});

const save = (initialHardMin: string, initialSoftMin: string) => {
  renderWithProviders(
    createElement(AppVersionAdminPage, { initialHardMin, initialSoftMin }),
    { locale: 'en' },
  );
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
};

describe('app versions page', () => {
  it('rejects a required minimum above the recommended one', async () => {
    save('5.0.0', '1.0.0');

    expect(
      await screen.findByText(
        'The required minimum cannot be higher than the recommended one.',
      ),
    ).toBeTruthy();
    expect(fetchWithCreds).not.toHaveBeenCalled();
  });

  it('saves equal versions', async () => {
    save('1.0.0', '1.0.0');

    await waitFor(() => expect(fetchWithCreds).toHaveBeenCalledTimes(1));
  });
});
