// @vitest-environment jsdom

import UpdateColors from '@/pages/admin/colors.page';
import { useFetchWithCreds } from '@/pages/lib/fetch';
import { useUserContext } from '@/pages/lib/UserContext';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from './helpers/renderWithProviders';

vi.mock('@/pages/lib/UserContext', () => ({ useUserContext: vi.fn() }));
vi.mock('@/pages/lib/fetch', () => ({ useFetchWithCreds: vi.fn() }));
vi.mock('@/pages/lib/apis', () => ({
  fetchBrands: vi.fn().mockResolvedValue([]),
}));
vi.mock('@/pages/components/admin/AdminLayout', () => ({
  default: ({ children }: { children: unknown }) => children,
}));
vi.mock('@/pages/components/Appbar', () => ({ SearchBar: (): null => null }));

const fetchMock = vi.fn();

describe('admin colors', { timeout: 20_000 }, () => {
  beforeEach(() => {
    vi.mocked(useUserContext).mockReturnValue({
      user: { id: 'me', grade: 'ADMIN' },
      accessToken: 'token',
    } as never);
    vi.mocked(useFetchWithCreds).mockReturnValue(fetchMock as never);
    fetchMock.mockImplementation(async ({ method }) =>
      method === 'GET'
        ? {
            success: true,
            data: [{ id: 'c1', name: 'Red', hex: '#ff0000', brandId: null }],
          }
        : { success: false, message: 'invalidColorHex' },
    );
  });

  it('translates the headers and the name field, and explains a bad code', async () => {
    const user = userEvent.setup();
    renderWithProviders(createElement(UpdateColors));
    expect(await screen.findByText('Color name')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Add Color' }));
    const dialog = screen.getByRole('dialog');
    await user.type(within(dialog).getByLabelText(/Color name/), 'Odd');
    const hex = within(dialog).getByLabelText(/Hex code/);
    await user.clear(hex);
    await user.type(hex, 'zzz');
    await user.click(within(dialog).getByRole('button', { name: 'Add' }));

    expect(
      await screen.findByText('Invalid color code. Use the form #RRGGBB.'),
    ).toBeTruthy();
  });
});
