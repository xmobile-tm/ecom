// @vitest-environment jsdom

import EditRateDialog from '@/pages/admin/prices/sheet/EditRateDialog';
import type { SheetPrice } from '@/pages/admin/prices/sheet/types';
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
const defaultRate = { id: 1, name: 'Esasy', rate: 19.5, isDefault: true };

const priceOn = (id: string, dollarRateId: number | null) =>
  ({ id, dollarRateId }) as unknown as SheetPrice;

const prices = [
  priceOn('p1', 3),
  priceOn('p2', 3),
  priceOn('p3', 1),
  priceOn('p4', null),
];

const renderDialog = (target: typeof rate) => {
  const onClose = vi.fn();
  const onSaved = vi.fn();
  renderWithProviders(
    createElement(EditRateDialog, { rate: target, prices, onClose, onSaved }),
  );
  return { onClose, onSaved };
};

describe('EditRateDialog', () => {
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

  it('renames with only the id and trimmed name, without asking to recalculate', async () => {
    const user = userEvent.setup();
    fetchMock.mockResolvedValueOnce({ success: true });
    const { onClose, onSaved } = renderDialog(rate);

    const input = screen.getByLabelText('Rate name');
    const save = screen.getByRole('button', { name: 'Save' });
    expect(input).toHaveValue('Bazar');
    expect(screen.getByLabelText('Rate')).toHaveValue(25.5);
    expect(save).toBeDisabled();

    await user.clear(input);
    expect(save).toBeDisabled();
    await user.type(input, '  Optom  {Enter}');

    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(onSaved).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith({
      accessToken: 'test-token',
      path: '/api/prices/rate',
      method: 'PUT',
      body: { id: 3, name: 'Optom' },
    });
  });

  it('asks before a new rate recalculates the prices on it, then sends it', async () => {
    const user = userEvent.setup();
    fetchMock.mockResolvedValueOnce({ success: true });
    const { onClose, onSaved } = renderDialog(rate);

    const rateInput = screen.getByLabelText('Rate');
    await user.clear(rateInput);
    await user.type(rateInput, '26');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(fetchMock).not.toHaveBeenCalled();
    expect(
      screen.getByText('Recalculate 2 prices at this rate?'),
    ).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(onSaved).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith({
      accessToken: 'test-token',
      path: '/api/prices/rate',
      method: 'PUT',
      body: { id: 3, rate: 26 },
    });
  });

  it('sends the new name along with a new rate', async () => {
    const user = userEvent.setup();
    fetchMock.mockResolvedValueOnce({ success: true });
    const { onClose } = renderDialog(rate);

    const nameInput = screen.getByLabelText('Rate name');
    await user.clear(nameInput);
    await user.type(nameInput, 'Optom');
    const rateInput = screen.getByLabelText('Rate');
    await user.clear(rateInput);
    await user.type(rateInput, '26.2');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(fetchMock).toHaveBeenCalledWith(
      expect.objectContaining({
        body: { id: 3, rate: 26.2, name: 'Optom' },
      }),
    );
  });

  it('counts every price for the default rate', async () => {
    const user = userEvent.setup();
    renderDialog(defaultRate);

    const rateInput = screen.getByLabelText('Rate');
    await user.clear(rateInput);
    await user.type(rateInput, '20');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(
      screen.getByText(/Recalculate all 4 prices at this rate\?/),
    ).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('goes back to the form without sending', async () => {
    const user = userEvent.setup();
    const { onClose } = renderDialog(rate);

    const rateInput = screen.getByLabelText('Rate');
    await user.clear(rateInput);
    await user.type(rateInput, '26');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await user.click(screen.getByRole('button', { name: 'Back' }));

    expect(screen.getByLabelText('Rate')).toHaveValue(26);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it.each(['0', '-5', ''])('refuses %j as a rate', async (value) => {
    const user = userEvent.setup();
    renderDialog(rate);

    const rateInput = screen.getByLabelText('Rate');
    await user.clear(rateInput);
    if (value !== '') await user.type(rateInput, value);

    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
  });

  it('stays open with an error when the rename fails', async () => {
    const user = userEvent.setup();
    fetchMock.mockResolvedValueOnce({ success: false });
    const { onClose, onSaved } = renderDialog(rate);

    await user.type(screen.getByLabelText('Rate name'), ' 2');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not rename the rate',
    );
    expect(onSaved).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('stays open with an error when the rate update fails', async () => {
    const user = userEvent.setup();
    fetchMock.mockResolvedValueOnce({ success: false });
    const { onClose, onSaved } = renderDialog(rate);

    const rateInput = screen.getByLabelText('Rate');
    await user.clear(rateInput);
    await user.type(rateInput, '26');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Failed to update the dollar rate.',
    );
    expect(screen.getByLabelText('Rate')).toHaveValue(26);
    expect(onSaved).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });
});
