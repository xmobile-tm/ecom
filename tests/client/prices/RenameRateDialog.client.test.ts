// @vitest-environment jsdom

import RenameRateDialog from '@/pages/admin/prices/sheet/RenameRateDialog';
import { useFetchWithCreds } from '@/pages/lib/fetch';
import { useUserContext } from '@/pages/lib/UserContext';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from '../helpers/renderWithProviders';

vi.mock('@/pages/lib/UserContext', () => ({ useUserContext: vi.fn() }));
vi.mock('@/pages/lib/fetch', () => ({ useFetchWithCreds: vi.fn() }));

const fetchMock = vi.fn();
const rate = { id: 3, name: 'Bazar', rate: 25.5, isDefault: false };

describe('RenameRateDialog', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(useUserContext).mockReturnValue({
      user: { id: 'me', grade: 'ADMIN' } as never,
      setUser: vi.fn(),
      accessToken: 'test-token',
      setAccessToken: vi.fn(),
      isLoading: false,
    });
    vi.mocked(useFetchWithCreds).mockReturnValue(fetchMock as never);
  });

  it('sends only the id and trimmed name, then calls onRenamed and onClose', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const onRenamed = vi.fn();
    fetchMock.mockResolvedValueOnce({ success: true });
    renderWithProviders(
      createElement(RenameRateDialog, { rate, onClose, onRenamed }),
    );

    const input = screen.getByLabelText('Rate name');
    const save = screen.getByRole('button', { name: 'Save' });
    expect(input).toHaveValue('Bazar');
    expect(save).toBeDisabled();

    await user.clear(input);
    expect(save).toBeDisabled();
    await user.type(input, '  Optom  {Enter}');

    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(onRenamed).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith({
      accessToken: 'test-token',
      path: '/api/prices/rate',
      method: 'PUT',
      body: { id: 3, name: 'Optom' },
    });
  });

  it('stays open with an error when the rename fails', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const onRenamed = vi.fn();
    fetchMock.mockResolvedValueOnce({ success: false });
    renderWithProviders(
      createElement(RenameRateDialog, { rate, onClose, onRenamed }),
    );

    await user.type(screen.getByLabelText('Rate name'), ' 2');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not rename the rate',
    );
    expect(onRenamed).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });
});
