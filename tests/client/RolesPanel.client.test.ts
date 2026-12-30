// @vitest-environment jsdom

import RolesPanel from '@/pages/admin/activity/RolesPanel';
import type { ManagedUser } from '@/pages/lib/adminUsers';
import { useFetchWithCreds } from '@/pages/lib/fetch';
import { useUserContext } from '@/pages/lib/UserContext';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from './helpers/renderWithProviders';

vi.mock('@/pages/lib/UserContext', () => ({
  useUserContext: vi.fn(),
}));

vi.mock('@/pages/lib/fetch', () => ({
  useFetchWithCreds: vi.fn(),
}));

const users: ManagedUser[] = [
  {
    id: 'me',
    name: 'Merdan',
    email: 'me@test.local',
    phoneNumber: null,
    grade: 'SUPERUSER',
    createdAt: '2026-01-01T00:00:00Z',
  },
  {
    id: 'u2',
    name: 'Aman',
    email: 'aman@test.local',
    phoneNumber: '+99365000000',
    grade: 'ADMIN',
    createdAt: '2026-01-01T00:00:00Z',
  },
];

const fetchMock = vi.fn();

describe('RolesPanel', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(useUserContext).mockReturnValue({
      user: { id: 'me' } as never,
      setUser: vi.fn(),
      accessToken: 'token',
      setAccessToken: vi.fn(),
      isLoading: false,
    });
    vi.mocked(useFetchWithCreds).mockReturnValue(fetchMock as never);
    fetchMock.mockImplementation(async ({ method, body }) =>
      method === 'GET'
        ? { success: true, data: { items: users, nextCursor: null } }
        : { success: true, data: { id: body.userId, grade: body.grade } },
    );
  });

  it('loads everyone without a filter and locks the viewer out of their own role', async () => {
    renderWithProviders(createElement(RolesPanel, { onRoleChanged: vi.fn() }));

    expect(await screen.findByText('Aman')).toBeTruthy();
    expect(fetchMock.mock.calls[0][0].path).toBe('/api/admin/users');

    expect(screen.queryByRole('button', { name: 'Staff' })).toBeNull();

    const own = screen.getByText('Merdan').closest('li') as HTMLElement;
    expect(within(own).getByText('(you)')).toBeTruthy();
    expect(
      within(own).getByRole('combobox').getAttribute('aria-disabled'),
    ).toBe('true');
  });

  it('searches by the debounced, trimmed term', async () => {
    renderWithProviders(createElement(RolesPanel, { onRoleChanged: vi.fn() }));
    await screen.findByText('Aman');

    await userEvent.type(
      screen.getByLabelText('Name, phone or email'),
      '  Aman ',
    );

    await waitFor(() =>
      expect(fetchMock).toHaveBeenLastCalledWith(
        expect.objectContaining({ path: '/api/admin/users?q=Aman' }),
      ),
    );
  });

  it('asks before changing a role, then saves it', async () => {
    const onRoleChanged = vi.fn();
    renderWithProviders(createElement(RolesPanel, { onRoleChanged }));
    const row = (await screen.findByText('Aman')).closest('li') as HTMLElement;

    await userEvent.click(within(row).getByRole('combobox'));
    await userEvent.click(screen.getByRole('option', { name: 'Customer' }));

    expect(
      screen.getByText("Change Aman's role from Admin to Customer?"),
    ).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    await userEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(onRoleChanged).toHaveBeenCalled());
    expect(fetchMock).toHaveBeenLastCalledWith(
      expect.objectContaining({
        method: 'PATCH',
        body: { userId: 'u2', grade: 'FREE' },
      }),
    );
    // The dialog hides the page from the a11y tree until its exit transition ends.
    await waitFor(() =>
      expect(within(row).getByRole('combobox').textContent).toBe('Customer'),
    );
  });

  it('explains the Helper role and saves it', async () => {
    renderWithProviders(createElement(RolesPanel, { onRoleChanged: vi.fn() }));
    const row = (await screen.findByText('Aman')).closest('li') as HTMLElement;
    const hint = 'Like an admin, but changes need approval.';

    await userEvent.click(within(row).getByRole('combobox'));
    const option = screen.getByRole('option', { name: /Helper/ });
    expect(within(option).getByText(hint)).toBeTruthy();
    await userEvent.click(option);

    expect(
      screen.getByText("Change Aman's role from Admin to Helper?"),
    ).toBeTruthy();
    expect(screen.getByText(hint)).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();

    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(within(row).getByRole('combobox').textContent).toBe('Helper'),
    );
    expect(fetchMock).toHaveBeenLastCalledWith(
      expect.objectContaining({ body: { userId: 'u2', grade: 'HELPER' } }),
    );
  });

  it('warns before promoting a Helper to Admin, and can be cancelled', async () => {
    fetchMock.mockResolvedValue({
      success: true,
      data: { items: [{ ...users[1], grade: 'HELPER' }], nextCursor: null },
    });
    renderWithProviders(createElement(RolesPanel, { onRoleChanged: vi.fn() }));
    const row = (await screen.findByText('Aman')).closest('li') as HTMLElement;

    await userEvent.click(within(row).getByRole('combobox'));
    await userEvent.click(screen.getByRole('option', { name: 'Admin' }));

    expect(screen.getByRole('alert').textContent).toBe(
      'Their changes will go live at once, without approval.',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
