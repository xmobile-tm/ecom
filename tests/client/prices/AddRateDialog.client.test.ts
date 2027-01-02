// @vitest-environment jsdom

import AddRateDialog from '@/pages/admin/prices/sheet/AddRateDialog';
import { useFetchWithCreds } from '@/pages/lib/fetch';
import { useUserContext } from '@/pages/lib/UserContext';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from '../helpers/renderWithProviders';

vi.mock('@/pages/lib/UserContext', () => ({ useUserContext: vi.fn() }));
vi.mock('@/pages/lib/fetch', () => ({ useFetchWithCreds: vi.fn() }));

const fetchMock = vi.fn();

describe('AddRateDialog', () => {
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

  it('disables Save until name is non-empty and rate is greater than 0', async () => {
    const user = userEvent.setup();
    renderWithProviders(
      createElement(AddRateDialog, {
        open: true,
        onClose: vi.fn(),
        onAdded: vi.fn(),
      }),
    );

    const dialog = screen.getByRole('dialog');
    const nameInput = within(dialog).getByLabelText('Rate name');
    const rateInput = within(dialog).getByLabelText('Rate');
    const saveButton = within(dialog).getByRole('button', { name: 'Save' });

    expect(saveButton).toBeDisabled();

    await user.type(nameInput, '   ');
    await user.type(rateInput, '20');
    expect(saveButton).toBeDisabled();

    await user.clear(nameInput);
    await user.type(nameInput, 'Bazar');
    await user.clear(rateInput);
    await user.type(rateInput, '0');
    expect(saveButton).toBeDisabled();

    await user.clear(rateInput);
    await user.type(rateInput, '-5');
    expect(saveButton).toBeDisabled();

    await user.clear(rateInput);
    await user.type(rateInput, '25.5');
    expect(saveButton).toBeEnabled();
  });

  it('posts trimmed name and numeric rate, then calls onAdded and onClose', async () => {
    const user = userEvent.setup();
    const order: string[] = [];
    const onAdded = vi.fn(() => order.push('onAdded'));
    const onClose = vi.fn(() => order.push('onClose'));

    fetchMock.mockResolvedValueOnce({
      success: true,
      data: { id: 3, name: 'Bazar', rate: 25.5, currency: 'TMT' },
    });

    renderWithProviders(
      createElement(AddRateDialog, { open: true, onClose, onAdded }),
    );

    const dialog = screen.getByRole('dialog');
    await user.type(within(dialog).getByLabelText('Rate name'), '  Bazar  ');
    await user.type(within(dialog).getByLabelText('Rate'), '25.5');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(onAdded).toHaveBeenCalledTimes(1));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith({
      accessToken: 'test-token',
      path: '/api/prices/rate',
      method: 'POST',
      body: { name: 'Bazar', rate: 25.5 },
    });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(order).toEqual(['onAdded', 'onClose']);
  });

  it('disables Save while request is in flight to prevent double submit', async () => {
    const user = userEvent.setup();
    const onAdded = vi.fn();
    const onClose = vi.fn();

    let resolveRequest!: (value: { success: boolean }) => void;
    fetchMock.mockReturnValueOnce(
      new Promise<{ success: boolean }>((resolve) => {
        resolveRequest = resolve;
      }),
    );

    renderWithProviders(
      createElement(AddRateDialog, { open: true, onClose, onAdded }),
    );

    const dialog = screen.getByRole('dialog');
    await user.type(within(dialog).getByLabelText('Rate name'), 'Optom');
    await user.type(within(dialog).getByLabelText('Rate'), '22');

    const saveButton = within(dialog).getByRole('button', { name: 'Save' });
    await user.click(saveButton);

    expect(saveButton).toBeDisabled();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    resolveRequest({ success: true });
    await waitFor(() => expect(onAdded).toHaveBeenCalledTimes(1));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('keeps dialog open and shows rateCreateFailed alert when response is unsuccessful', async () => {
    const user = userEvent.setup();
    const onAdded = vi.fn();
    const onClose = vi.fn();

    fetchMock.mockResolvedValueOnce({
      success: false,
      message: 'Rate already exists',
    });

    renderWithProviders(
      createElement(AddRateDialog, { open: true, onClose, onAdded }),
    );

    const dialog = screen.getByRole('dialog');
    await user.type(within(dialog).getByLabelText('Rate name'), 'Bazar');
    await user.type(within(dialog).getByLabelText('Rate'), '25');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));

    const alert = await within(dialog).findByRole('alert');
    expect(alert).toHaveTextContent('Could not add the rate');
    expect(onAdded).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('keeps dialog open and shows rateCreateFailed alert when request throws', async () => {
    const user = userEvent.setup();
    const onAdded = vi.fn();
    const onClose = vi.fn();

    fetchMock.mockRejectedValueOnce(new Error('Network error'));

    renderWithProviders(
      createElement(AddRateDialog, { open: true, onClose, onAdded }),
    );

    const dialog = screen.getByRole('dialog');
    await user.type(within(dialog).getByLabelText('Rate name'), 'Bazar');
    await user.type(within(dialog).getByLabelText('Rate'), '25');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));

    const alert = await within(dialog).findByRole('alert');
    expect(alert).toHaveTextContent('Could not add the rate');
    expect(onAdded).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('resets fields and error when reopened', async () => {
    const user = userEvent.setup();
    const onAdded = vi.fn();
    const onClose = vi.fn();

    fetchMock.mockResolvedValueOnce({ success: false });

    const { rerender } = renderWithProviders(
      createElement(AddRateDialog, { open: true, onClose, onAdded }),
    );

    const dialog = screen.getByRole('dialog');
    await user.type(within(dialog).getByLabelText('Rate name'), 'Bazar');
    await user.type(within(dialog).getByLabelText('Rate'), '25');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    await within(dialog).findByRole('alert');

    rerender(createElement(AddRateDialog, { open: false, onClose, onAdded }));
    rerender(createElement(AddRateDialog, { open: true, onClose, onAdded }));

    const reopened = screen.getByRole('dialog');
    expect(within(reopened).getByLabelText('Rate name')).toHaveValue('');
    expect(within(reopened).getByLabelText('Rate')).toHaveValue(null);
    expect(within(reopened).queryByRole('alert')).toBeNull();
  });
});
