// @vitest-environment jsdom

/**
 * A HELPER's price sheet upload: sent for approval it clears the review;
 * refused, the file (or the reviewed changes) stays on screen. Nothing ever
 * claims to have been saved.
 */
import PricesBulkTab from '@/pages/admin/prices/bulkUpload/PricesBulkTab';
import { parsePriceSheet } from '@/pages/admin/prices/bulkUpload/priceSheet';
import { useFetchWithCreds } from '@/pages/lib/fetch';
import { reportHelperRefusal } from '@/pages/lib/helperRefusal';
import { useUserContext } from '@/pages/lib/UserContext';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from '../helpers/renderWithProviders';

vi.mock('next/router', () => ({ useRouter: () => ({ locale: 'en' }) }));
vi.mock('@/pages/lib/UserContext', () => ({ useUserContext: vi.fn() }));
vi.mock('@/pages/lib/fetch', () => ({ useFetchWithCreds: vi.fn() }));
vi.mock('@/pages/admin/prices/bulkUpload/priceSheet', () => ({
  NOT_A_PRICE_SHEET: 'NOT_A_PRICE_SHEET',
  parsePriceSheet: vi.fn(),
}));
vi.mock('@/pages/admin/prices/priceList/usePriceListData', () => ({
  usePriceListData: () => ({
    allPrices: [] as never[],
    rates: [] as never[],
    brands: [] as never[],
    brandPriceIds: {},
    reloadPrices: vi.fn(),
  }),
}));
vi.mock('@/pages/admin/prices/priceList/PriceSelection', () => ({
  PriceSelectionFields: (): null => null,
  usePriceSelection: () => ({
    priceCount: 0,
    sections: [] as never[],
    fileName: 'prices',
  }),
}));

const REFUSAL = 'This change needs approval and was not saved.';

const preview = {
  success: true,
  data: {
    changes: [
      {
        id: 'p1',
        row: 3,
        name: 'iPhone',
        from: { usd: '10', tmt: '200' },
        to: { usd: '11', tmt: '220' },
        bigChange: false,
        saleEnds: false,
      },
    ],
    unchangedCount: 0,
    errors: [] as never[],
  },
};
const refusal = () =>
  reportHelperRefusal({ success: false, code: 'HELPER_NEEDS_APPROVAL' });

const fetchWithCreds = vi.fn();

const upload = () => {
  const file = new File(['x'], 'new-prices.xlsx');
  Object.defineProperty(file, 'arrayBuffer', {
    value: async () => new ArrayBuffer(0),
  });
  fireEvent.change(document.querySelector('input[type="file"]')!, {
    target: { files: [file] },
  });
};

beforeEach(() => {
  vi.mocked(useUserContext).mockReturnValue({ accessToken: 'token' } as never);
  vi.mocked(useFetchWithCreds).mockReturnValue(fetchWithCreds as never);
  fetchWithCreds.mockReset();
  vi.mocked(parsePriceSheet).mockResolvedValue({
    rows: [{ row: 3, id: 'p1', usd: '11', tmt: '', section: 'Phones' }],
  });
});

describe('bulk price upload for a Helper', () => {
  it('clears the reviewed changes once they are sent for approval', async () => {
    fetchWithCreds
      .mockImplementationOnce(async () => preview)
      .mockImplementation(async () =>
        reportHelperRefusal({ success: false, code: 'SENT_FOR_APPROVAL' }),
      );
    renderWithProviders(createElement(PricesBulkTab), { locale: 'en' });
    upload();
    await screen.findByText('iPhone');

    await userEvent
      .setup()
      .click(screen.getByRole('button', { name: /apply/i }));

    expect(
      await screen.findByText('Sent for approval. Not live yet.'),
    ).toBeTruthy();
    expect(screen.queryByText('iPhone')).toBeNull();
    expect(screen.queryByText(/updated/i)).toBeNull();
    // The hint and the message: no success or error toast.
    expect(screen.queryAllByRole('alert')).toHaveLength(2);
  });

  it('translates another server error instead of showing it raw', async () => {
    fetchWithCreds.mockResolvedValue({
      success: false,
      message: 'Price not found',
    });
    renderWithProviders(createElement(PricesBulkTab), { locale: 'en' });
    upload();

    expect(
      await screen.findByText('Price not found. It may have been deleted.'),
    ).toBeTruthy();
  });

  it('keeps the chosen file on screen when the upload is refused', async () => {
    fetchWithCreds.mockImplementation(async () => refusal());
    renderWithProviders(createElement(PricesBulkTab), { locale: 'en' });
    upload();

    expect(await screen.findByText('new-prices.xlsx')).toBeTruthy();
    expect(screen.getByText(REFUSAL)).toBeTruthy();
    // No error toast of the screen's own on top of the refusal.
    expect(screen.queryAllByRole('alert')).toHaveLength(2);
  });

  it('keeps the reviewed changes when applying them is refused', async () => {
    fetchWithCreds
      .mockImplementationOnce(async () => preview)
      .mockImplementation(async () => refusal());
    renderWithProviders(createElement(PricesBulkTab), { locale: 'en' });
    upload();
    const apply = () =>
      screen.getByRole('button', { name: /apply/i }) as HTMLButtonElement;
    await screen.findByText('iPhone');

    await userEvent.setup().click(apply());

    await waitFor(() => expect(fetchWithCreds).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(apply().disabled).toBe(false));
    expect(screen.getByText('iPhone')).toBeTruthy();
    expect(screen.queryByText(/updated/i)).toBeNull();
    // Only the hint: no success or error toast.
    expect(screen.queryAllByRole('alert')).toHaveLength(1);
  });
});
