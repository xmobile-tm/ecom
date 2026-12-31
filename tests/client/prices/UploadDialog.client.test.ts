// @vitest-environment jsdom

import enMessages from '@/i18n/en.json';
import {
  NOT_A_PRICE_SHEET,
  parsePriceSheet,
} from '@/pages/admin/prices/bulkUpload/priceSheet';
import UploadDialog from '@/pages/admin/prices/sheet/UploadDialog';
import { useFetchWithCreds } from '@/pages/lib/fetch';
import { useUserContext } from '@/pages/lib/UserContext';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock(
  '@/pages/admin/prices/bulkUpload/priceSheet',
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import('@/pages/admin/prices/bulkUpload/priceSheet')
      >();
    return {
      ...actual,
      parsePriceSheet: vi.fn(),
    };
  },
);
vi.mock('@/pages/components/admin/approvals/WaitingSuggestionsNote', () => ({
  default: (): null => null,
}));
vi.mock('@/pages/lib/fetch', () => ({ useFetchWithCreds: vi.fn() }));
vi.mock('@/pages/lib/UserContext', () => ({ useUserContext: vi.fn() }));

function makeFile(name = 'prices.xlsx'): File {
  const file = new File([new Uint8Array([1, 2, 3])], name, {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  if (typeof file.arrayBuffer !== 'function') {
    Object.defineProperty(file, 'arrayBuffer', {
      value: async () => new Uint8Array([1, 2, 3]).buffer,
    });
  }
  return file;
}

function renderDialog(props: {
  open?: boolean;
  onClose?: () => void;
  onApplied?: () => void;
}) {
  return render(
    // eslint-disable-next-line react/no-children-prop
    React.createElement(NextIntlClientProvider, {
      locale: 'en',
      messages: enMessages,
      children: React.createElement(UploadDialog, {
        open: props.open ?? true,
        onClose: props.onClose ?? vi.fn(),
        onApplied: props.onApplied ?? vi.fn(),
      }),
    }),
  );
}

describe('UploadDialog', () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.clearAllMocks();
    fetchMock = vi.fn();
    vi.mocked(useFetchWithCreds).mockReturnValue(fetchMock as never);
    vi.mocked(useUserContext).mockReturnValue({
      user: { id: 'u1', grade: 'ADMIN' } as never,
      setUser: vi.fn() as never,
      accessToken: 'tok-1',
      setAccessToken: vi.fn() as never,
      isLoading: false,
    });
  });

  it('calls onApplied once after a successful apply', async () => {
    const onApplied = vi.fn();
    vi.mocked(parsePriceSheet).mockResolvedValue({
      rows: [
        {
          row: 3,
          id: 'p1',
          usd: '12',
          tmt: '',
          section: 'Phones',
        },
      ],
    });

    fetchMock
      .mockResolvedValueOnce({
        success: true,
        data: {
          changes: [
            {
              id: 'p1',
              row: 3,
              name: 'Phone A',
              from: { usd: '10', tmt: '200' },
              to: { usd: '12', tmt: '240' },
              bigChange: false,
              saleEnds: false,
            },
          ],
          unchangedCount: 0,
          errors: [],
        },
      })
      .mockResolvedValueOnce({
        success: true,
        data: {
          updatedCount: 1,
          errors: [],
        },
      });

    renderDialog({ onApplied });

    const input = document.querySelector(
      'input[type="file"]',
    ) as HTMLInputElement;
    expect(input).not.toBeNull();

    fireEvent.change(input, { target: { files: [makeFile()] } });

    const applyButton = await screen.findByRole('button', {
      name: 'Apply 1 change',
    });
    expect(onApplied).not.toHaveBeenCalled();

    fireEvent.click(applyButton);

    await waitFor(() => expect(onApplied).toHaveBeenCalledTimes(1));
    expect(await screen.findByText('1 price updated')).toBeInTheDocument();
  });

  it('shows priceSheetInvalid when the uploaded file is not a price sheet', async () => {
    const onApplied = vi.fn();
    vi.mocked(parsePriceSheet).mockRejectedValue(new Error(NOT_A_PRICE_SHEET));

    renderDialog({ onApplied });

    const input = document.querySelector(
      'input[type="file"]',
    ) as HTMLInputElement;
    expect(input).not.toBeNull();

    fireEvent.change(input, { target: { files: [makeFile('random.xlsx')] } });

    expect(
      await screen.findByText(enMessages.priceSheetInvalid),
    ).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(onApplied).not.toHaveBeenCalled();
  });
});
