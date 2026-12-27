// @vitest-environment jsdom

import enMessages from '@/i18n/en.json';
import * as priceListLib from '@/pages/admin/prices/priceList/lib';
import { usePriceListData } from '@/pages/admin/prices/priceList/usePriceListData';
import DownloadPanel, {
  type ExportActions,
} from '@/pages/admin/prices/sheet/DownloadPanel';
import { useCategoryContext } from '@/pages/lib/CategoryContext';
import { useFetchWithCreds } from '@/pages/lib/fetch';
import type { BrandProps, ExtendedCategory } from '@/pages/lib/types';
import { useUserContext } from '@/pages/lib/UserContext';
import type { Prices } from '@prisma/client';
import {
  act,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import mockRouter from 'next-router-mock';
import React, { createRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/pages/admin/prices/priceList/usePriceListData', () => ({
  usePriceListData: vi.fn(),
}));

vi.mock('@/pages/lib/CategoryContext', () => ({
  useCategoryContext: vi.fn(),
}));

vi.mock('@/pages/lib/UserContext', () => ({
  useUserContext: vi.fn(),
}));

vi.mock('@/pages/lib/fetch', () => ({
  useFetchWithCreds: vi.fn(),
}));

function makePrice(id: string, overrides: Partial<Prices> = {}): Prices {
  return {
    id,
    name: `Item ${id}`,
    price: '10',
    priceInTmt: '200',
    displayPriceTmt: '200',
    salePriceTmt: null,
    categoryId: 'cat-1',
    productId: null,
    dollarRateId: 1,
    outOfStockAt: null,
    createdAt: new Date('2026-01-01T00:00:00Z'),
    updatedAt: new Date('2026-01-01T00:00:00Z'),
    priceCheckedAt: new Date('2026-01-01T00:00:00Z'),
    ...overrides,
  };
}

const sampleCategories: ExtendedCategory[] = [
  {
    id: 'cat-1',
    name: '{"en":"Phones","ru":"Телефоны","tk":"Telefonlar"}',
    slug: 'phones',
    imgUrl: null,
    popular: false,
    sortOrder: 0,
    deletedAt: null,
    predecessorId: null,
    createdAt: new Date('2026-01-01T00:00:00Z'),
    updatedAt: new Date('2026-01-01T00:00:00Z'),
    successorCategories: [],
  },
  {
    id: 'cat-2',
    name: '{"en":"Tablets","ru":"Планшеты","tk":"Planşetler"}',
    slug: 'tablets',
    imgUrl: null,
    popular: false,
    sortOrder: 1,
    deletedAt: null,
    predecessorId: null,
    createdAt: new Date('2026-01-01T00:00:00Z'),
    updatedAt: new Date('2026-01-01T00:00:00Z'),
    successorCategories: [],
  },
];

const sampleBrands: BrandProps[] = [
  { id: 'brand-1', name: 'Apple' } as BrandProps,
];

const sampleRates: priceListLib.PriceListRate[] = [
  { id: 1, name: 'Manat', rate: 20, isDefault: true },
];

const samplePrices: Prices[] = [
  makePrice('p1', { name: 'Phone A', categoryId: 'cat-1' }),
  makePrice('p2', { name: 'Tablet B', categoryId: 'cat-2' }),
  makePrice('p3', {
    name: 'Sold Out C',
    categoryId: 'cat-1',
    outOfStockAt: new Date('2026-01-02T00:00:00Z'),
  }),
];

function renderPanel(
  overrides: Partial<{
    unsaved: boolean;
    online: boolean;
    version: number;
    actionsRef: React.MutableRefObject<ExportActions | null>;
    onReadyChange: (ready: boolean) => void;
  }> = {},
) {
  const actionsRef = overrides.actionsRef ?? createRef<ExportActions | null>();
  const onReadyChange = overrides.onReadyChange ?? vi.fn();
  const result = render(
    // eslint-disable-next-line react/no-children-prop
    React.createElement(NextIntlClientProvider, {
      locale: 'en',
      messages: enMessages,
      children: React.createElement(DownloadPanel, {
        unsaved: overrides.unsaved ?? false,
        online: overrides.online ?? true,
        version: overrides.version ?? 0,
        actionsRef,
        onReadyChange,
      }),
    }),
  );
  return { ...result, actionsRef, onReadyChange };
}

describe('DownloadPanel', () => {
  let buildBlobSpy: ReturnType<typeof vi.spyOn>;
  let createObjectURLSpy: ReturnType<
    typeof vi.fn<(obj: Blob | MediaSource) => string>
  >;
  let revokeObjectURLSpy: ReturnType<typeof vi.fn<(url: string) => void>>;
  let assignSpy: ReturnType<typeof vi.fn>;
  let anchorClickSpy: ReturnType<typeof vi.spyOn>;
  let originalLocation: Location;
  let originalCreateObjectURL: typeof URL.createObjectURL;
  let originalRevokeObjectURL: typeof URL.revokeObjectURL;

  beforeEach(() => {
    vi.clearAllMocks();
    mockRouter.locale = 'en';

    vi.mocked(useCategoryContext).mockReturnValue({
      categories: sampleCategories,
      setCategories: vi.fn(),
      setSelectedCategoryId: vi.fn(),
    });

    vi.mocked(usePriceListData).mockReturnValue({
      allPrices: samplePrices,
      rates: sampleRates,
      brands: sampleBrands,
      brandPriceIds: { 'brand-1': ['p1', 'p2'] },
      failed: false,
      retry: vi.fn(),
      reloadPrices: vi.fn().mockResolvedValue(undefined),
    });

    buildBlobSpy = vi
      .spyOn(priceListLib, 'buildPriceListBlob')
      .mockResolvedValue(new Blob(['xlsx']));

    originalCreateObjectURL = URL.createObjectURL;
    originalRevokeObjectURL = URL.revokeObjectURL;
    createObjectURLSpy = vi
      .fn<(obj: Blob | MediaSource) => string>()
      .mockReturnValue('blob:mock-url');
    revokeObjectURLSpy = vi.fn<(url: string) => void>();
    URL.createObjectURL = createObjectURLSpy;
    URL.revokeObjectURL = revokeObjectURLSpy;

    anchorClickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => {});

    originalLocation = window.location;
    assignSpy = vi.fn();
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: {
        ...originalLocation,
        assign: assignSpy,
      },
    });
  });

  afterEach(() => {
    URL.createObjectURL = originalCreateObjectURL;
    URL.revokeObjectURL = originalRevokeObjectURL;
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: originalLocation,
    });
    vi.restoreAllMocks();
  });

  it('disables buttons with unsaved changes and shows reason when actions are invoked', async () => {
    const { actionsRef } = renderPanel({ unsaved: true, online: true });

    const downloadBtn = screen.getByRole('button', { name: 'Download' });
    const mailBtn = screen.getByRole('button', { name: 'Send as mail' });
    expect(downloadBtn).toBeDisabled();
    expect(mailBtn).toBeDisabled();

    await act(async () => {
      await actionsRef.current?.download();
    });

    expect(buildBlobSpy).not.toHaveBeenCalled();
    expect(assignSpy).not.toHaveBeenCalled();
    expect(
      screen.getAllByText('Save your changes first').length,
    ).toBeGreaterThan(0);
  });

  it('disables buttons when offline and shows reason when actions are invoked', async () => {
    const { actionsRef } = renderPanel({ unsaved: false, online: false });

    expect(screen.getByRole('button', { name: 'Download' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Send as mail' })).toBeDisabled();

    await act(async () => {
      await actionsRef.current?.mail();
    });

    expect(buildBlobSpy).not.toHaveBeenCalled();
    expect(assignSpy).not.toHaveBeenCalled();
    expect(screen.getAllByText('Needs internet').length).toBeGreaterThan(0);
  });

  it('mail downloads then opens mailto with the file name as subject and shows attach notice', async () => {
    const callOrder: string[] = [];
    buildBlobSpy.mockImplementation(async () => {
      callOrder.push('blob');
      return new Blob(['xlsx']);
    });
    anchorClickSpy.mockImplementation(() => {
      callOrder.push('click');
    });
    assignSpy.mockImplementation(() => {
      callOrder.push('mailto');
    });

    renderPanel({ unsaved: false, online: true });

    const fileInput = screen.getByLabelText('File name') as HTMLInputElement;
    fireEvent.change(fileInput, { target: { value: 'April Prices' } });

    const mailBtn = screen.getByRole('button', { name: 'Send as mail' });
    expect(mailBtn).toBeEnabled();

    await act(async () => {
      fireEvent.click(mailBtn);
    });

    await waitFor(() => expect(assignSpy).toHaveBeenCalledTimes(1));

    expect(callOrder).toEqual(['blob', 'click', 'mailto']);
    const expectedFile = 'April Prices.xlsx';
    const expectedHref = `mailto:?subject=${encodeURIComponent(expectedFile)}&body=${encodeURIComponent(
      `The price list is attached: ${expectedFile}`,
    )}`;
    expect(assignSpy).toHaveBeenCalledWith(expectedHref);
    expect(
      screen.getByText(
        `Attach ${expectedFile} from your Downloads folder to the email`,
      ),
    ).toBeInTheDocument();
  });

  it('does not open mailto when download fails', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    buildBlobSpy.mockRejectedValueOnce(new Error('boom'));

    renderPanel({ unsaved: false, online: true });

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Send as mail' }));
    });

    await waitFor(() =>
      expect(
        screen.getByText('Could not download prices.'),
      ).toBeInTheDocument(),
    );
    expect(assignSpy).not.toHaveBeenCalled();
    errorSpy.mockRestore();
  });

  it('unticking USD passes withIds false and shows no-reupload note', async () => {
    renderPanel({ unsaved: false, online: true });

    expect(
      screen.queryByText('This file cannot be uploaded back'),
    ).not.toBeInTheDocument();

    const usdCheckbox = screen.getByLabelText('USD');
    fireEvent.click(usdCheckbox);

    expect(
      screen.getByText('This file cannot be uploaded back'),
    ).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Download' }));
    });

    await waitFor(() => expect(buildBlobSpy).toHaveBeenCalledTimes(1));
    const options = buildBlobSpy.mock.calls[0][3];
    expect(options).toEqual({
      columns: {
        manat: true,
        usd: false,
        oldManat: true,
        rate: true,
        rateTable: true,
      },
      withIds: false,
      soldOutLabel: undefined,
    });
  });

  it('treats nothing ticked as all categories, shows matching count, and supports include out of stock', async () => {
    renderPanel({ unsaved: false, online: true });

    // Only 2 in-stock prices across 2 categories initially.
    expect(screen.getByText('2 prices in 2 categories')).toBeInTheDocument();

    // Turn on include out of stock -> all 3 prices included and soldOutLabel passed.
    fireEvent.click(screen.getByLabelText('Include out of stock'));
    expect(screen.getByText('3 prices in 2 categories')).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Download' }));
    });

    await waitFor(() => expect(buildBlobSpy).toHaveBeenCalledTimes(1));
    const [sections, , , options] = buildBlobSpy.mock.calls[0];
    expect(sections).toHaveLength(2);
    expect(
      sections.reduce(
        (sum: number, s: priceListLib.PriceListSection) =>
          sum + s.prices.length,
        0,
      ),
    ).toBe(3);
    expect(options).toEqual({
      columns: {
        manat: true,
        usd: true,
        oldManat: true,
        rate: true,
        rateTable: true,
      },
      withIds: true,
      soldOutLabel: 'out of stock',
    });
  });

  it('passes withIds false and shows note when price count exceeds row limit', async () => {
    const manyPrices = Array.from({ length: 5001 }, (_, idx) =>
      makePrice(`p-${idx}`, { name: `Phone ${idx}`, categoryId: 'cat-1' }),
    );
    vi.mocked(usePriceListData).mockReturnValue({
      allPrices: manyPrices,
      rates: sampleRates,
      brands: sampleBrands,
      brandPriceIds: {},
      failed: false,
      retry: vi.fn(),
      reloadPrices: vi.fn().mockResolvedValue(undefined),
    });

    renderPanel({ unsaved: false, online: true });

    expect(
      screen.getByText('This file cannot be uploaded back'),
    ).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Download' }));
    });

    await waitFor(() => expect(buildBlobSpy).toHaveBeenCalledTimes(1));
    expect(buildBlobSpy.mock.calls[0][3]?.withIds).toBe(false);
  });

  it('reports readiness on load and false on unmount, and ignores concurrent calls', async () => {
    let resolveBlob!: (blob: Blob) => void;
    buildBlobSpy.mockImplementation(
      () =>
        new Promise<Blob>((resolve) => {
          resolveBlob = resolve;
        }),
    );

    const onReadyChange = vi.fn();
    const { actionsRef, unmount } = renderPanel({ onReadyChange });

    expect(onReadyChange).toHaveBeenCalledWith(true);
    expect(actionsRef.current).not.toBeNull();

    // Start two calls back-to-back while the first is still running.
    let firstPromise!: Promise<void>;
    let secondPromise!: Promise<void>;
    act(() => {
      firstPromise = actionsRef.current!.download();
      secondPromise = actionsRef.current!.download();
    });

    expect(buildBlobSpy).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveBlob(new Blob(['xlsx']));
      await Promise.all([firstPromise, secondPromise]);
    });

    unmount();
    expect(onReadyChange).toHaveBeenLastCalledWith(false);
    expect(actionsRef.current).toBeNull();
  });

  it('shows data load errors via Snackbar', async () => {
    let capturedOnError: ((key: string) => void) | undefined;
    vi.mocked(usePriceListData).mockImplementation((onError) => {
      capturedOnError = onError;
      return {
        allPrices: [],
        rates: [],
        brands: [],
        brandPriceIds: {},
        failed: false,
        retry: vi.fn(),
        reloadPrices: vi.fn().mockResolvedValue(undefined),
      };
    });

    const onReadyChange = vi.fn();
    renderPanel({ onReadyChange });

    expect(onReadyChange).toHaveBeenCalledWith(false);
    expect(screen.getByRole('button', { name: 'Download' })).toBeDisabled();

    act(() => {
      capturedOnError?.('fetchRatesError');
    });

    expect(
      screen.getByText('Error fetching exchange rates.'),
    ).toBeInTheDocument();
  });

  it('refetches prices, rates, and brands when version changes and reports ready false while reloading', async () => {
    const actualDataModule = await vi.importActual<
      typeof import('@/pages/admin/prices/priceList/usePriceListData')
    >('@/pages/admin/prices/priceList/usePriceListData');
    vi.mocked(usePriceListData).mockImplementation(
      actualDataModule.usePriceListData,
    );

    vi.mocked(useUserContext).mockReturnValue({
      accessToken: 'test-token',
    } as ReturnType<typeof useUserContext>);

    let pricesCall = 0;
    let ratesCall = 0;
    let brandsCall = 0;
    let brandPricesCall = 0;
    let resolveReloadPrices!: (res: {
      success: boolean;
      data: Prices[];
    }) => void;

    const updatedPrices: Prices[] = [
      ...samplePrices,
      makePrice('p4', { name: 'Phone D', categoryId: 'cat-1' }),
    ];

    const fetchWithCredsMock = vi.fn(async ({ path }: { path: string }) => {
      if (path === '/api/prices') {
        pricesCall += 1;
        if (pricesCall === 1) {
          return { success: true, data: samplePrices };
        }
        return new Promise<{ success: boolean; data: Prices[] }>((resolve) => {
          resolveReloadPrices = resolve;
        });
      }
      if (path === '/api/prices/rate') {
        ratesCall += 1;
        return {
          success: true,
          data: sampleRates.map((r) => ({ ...r, currency: 'TMT' })),
        };
      }
      if (path === '/api/brand') {
        brandsCall += 1;
        return { success: true, data: sampleBrands };
      }
      if (path === '/api/prices/brands') {
        brandPricesCall += 1;
        return { success: true, data: { 'brand-1': ['p1', 'p2'] } };
      }
      return { success: false, message: 'Unexpected path' };
    });
    vi.mocked(useFetchWithCreds).mockReturnValue(
      fetchWithCredsMock as unknown as ReturnType<typeof useFetchWithCreds>,
    );

    const actionsRef = createRef<ExportActions | null>();
    const onReadyChange = vi.fn();

    const { rerender } = render(
      // eslint-disable-next-line react/no-children-prop
      React.createElement(NextIntlClientProvider, {
        locale: 'en',
        messages: enMessages,
        children: React.createElement(DownloadPanel, {
          unsaved: false,
          online: true,
          version: 1,
          actionsRef,
          onReadyChange,
        }),
      }),
    );

    await waitFor(() => {
      expect(onReadyChange).toHaveBeenLastCalledWith(true);
    });
    expect(screen.getByText('2 prices in 2 categories')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Download' })).toBeEnabled();
    expect(pricesCall).toBe(1);
    expect(ratesCall).toBe(1);
    expect(brandsCall).toBe(1);
    expect(brandPricesCall).toBe(1);

    // Bump version -> must immediately report not ready and refetch prices.
    rerender(
      // eslint-disable-next-line react/no-children-prop
      React.createElement(NextIntlClientProvider, {
        locale: 'en',
        messages: enMessages,
        children: React.createElement(DownloadPanel, {
          unsaved: false,
          online: true,
          version: 2,
          actionsRef,
          onReadyChange,
        }),
      }),
    );

    expect(onReadyChange).toHaveBeenLastCalledWith(false);
    expect(screen.getByRole('button', { name: 'Download' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Send as mail' })).toBeDisabled();
    await waitFor(() => {
      expect(pricesCall).toBe(2);
    });

    // Finish reloading -> rates and brands are refetched too, and ready flips back to true.
    await act(async () => {
      resolveReloadPrices({ success: true, data: updatedPrices });
    });

    await waitFor(() => {
      expect(onReadyChange).toHaveBeenLastCalledWith(true);
    });
    expect(ratesCall).toBe(2);
    expect(brandsCall).toBe(2);
    expect(brandPricesCall).toBe(2);
    expect(screen.getByText('3 prices in 2 categories')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Download' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Send as mail' })).toBeEnabled();
  });

  it('unticking both Rate and Rate table passes withIds false and shows no-reupload note', async () => {
    renderPanel({ unsaved: false, online: true });

    const rateCheckbox = screen.getByLabelText('Rate');
    const rateTableCheckbox = screen.getByLabelText('Rate table');

    // Unticking only Rate keeps withIds true and no warning.
    fireEvent.click(rateCheckbox);
    expect(
      screen.queryByText('This file cannot be uploaded back'),
    ).not.toBeInTheDocument();

    // Unticking Rate table as well disables reupload.
    fireEvent.click(rateTableCheckbox);
    expect(
      screen.getByText('This file cannot be uploaded back'),
    ).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Download' }));
    });

    await waitFor(() => expect(buildBlobSpy).toHaveBeenCalledTimes(1));
    expect(buildBlobSpy.mock.calls[0][3]).toEqual({
      columns: {
        manat: true,
        usd: true,
        oldManat: true,
        rate: false,
        rateTable: false,
      },
      withIds: false,
      soldOutLabel: undefined,
    });
  });

  it('stops loading, stays not ready, and offers Try again when prices or rates fail to load or reload', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const actualDataModule = await vi.importActual<
      typeof import('@/pages/admin/prices/priceList/usePriceListData')
    >('@/pages/admin/prices/priceList/usePriceListData');
    vi.mocked(usePriceListData).mockImplementation(
      actualDataModule.usePriceListData,
    );

    vi.mocked(useUserContext).mockReturnValue({
      accessToken: 'test-token',
    } as ReturnType<typeof useUserContext>);

    let failPrices = false;
    let failRates = true;
    const v2Prices: Prices[] = [
      ...samplePrices,
      makePrice('p4', { name: 'Phone D', categoryId: 'cat-1' }),
    ];
    let currentPrices = samplePrices;

    const fetchWithCredsMock = vi.fn(async ({ path }: { path: string }) => {
      if (path === '/api/prices') {
        if (failPrices) return { success: false, message: 'Prices boom' };
        return { success: true, data: currentPrices };
      }
      if (path === '/api/prices/rate') {
        if (failRates) return { success: false, message: 'Rates boom' };
        return {
          success: true,
          data: sampleRates.map((r) => ({ ...r, currency: 'TMT' })),
        };
      }
      if (path === '/api/brand') {
        return { success: true, data: sampleBrands };
      }
      if (path === '/api/prices/brands') {
        return { success: true, data: { 'brand-1': ['p1', 'p2'] } };
      }
      return { success: false, message: 'Unexpected path' };
    });
    vi.mocked(useFetchWithCreds).mockReturnValue(
      fetchWithCredsMock as unknown as ReturnType<typeof useFetchWithCreds>,
    );

    // Direct hook check: loading becomes false and failed becomes true after failure.
    const onError = vi.fn();
    const { result: hookResult, unmount: unmountHook } = renderHook(() =>
      actualDataModule.usePriceListData(onError, 1),
    );
    await waitFor(() => expect(hookResult.current.failed).toBe(true));
    expect(hookResult.current.loading).toBe(false);
    expect(typeof hookResult.current.retry).toBe('function');
    unmountHook();

    // DownloadPanel check: initial failure -> Try again -> succeeds -> v2 reload fails -> never exports stale v1 -> Try again -> succeeds.
    const actionsRef = createRef<ExportActions | null>();
    const onReadyChange = vi.fn();

    const { rerender } = render(
      // eslint-disable-next-line react/no-children-prop
      React.createElement(NextIntlClientProvider, {
        locale: 'en',
        messages: enMessages,
        children: React.createElement(DownloadPanel, {
          unsaved: false,
          online: true,
          version: 1,
          actionsRef,
          onReadyChange,
        }),
      }),
    );

    const tryAgainBtn = await screen.findByRole('button', {
      name: enMessages.priceSheetTryAgain,
    });
    expect(onReadyChange).toHaveBeenLastCalledWith(false);
    expect(screen.getByRole('button', { name: 'Download' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Send as mail' })).toBeDisabled();

    // Retry initial load -> succeeds.
    failRates = false;
    fireEvent.click(tryAgainBtn);

    await waitFor(() => expect(onReadyChange).toHaveBeenLastCalledWith(true));
    expect(
      screen.queryByRole('button', { name: enMessages.priceSheetTryAgain }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Download' })).toBeEnabled();

    // Bump version to 2 with failing prices -> must NOT export stale v1 data.
    failPrices = true;
    currentPrices = v2Prices;
    rerender(
      // eslint-disable-next-line react/no-children-prop
      React.createElement(NextIntlClientProvider, {
        locale: 'en',
        messages: enMessages,
        children: React.createElement(DownloadPanel, {
          unsaved: false,
          online: true,
          version: 2,
          actionsRef,
          onReadyChange,
        }),
      }),
    );

    const retryReloadBtn = await screen.findByRole('button', {
      name: enMessages.priceSheetTryAgain,
    });
    expect(onReadyChange).toHaveBeenLastCalledWith(false);
    expect(screen.getByRole('button', { name: 'Download' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Send as mail' })).toBeDisabled();

    // Retry v2 reload -> succeeds with fresh v2 data.
    failPrices = false;
    fireEvent.click(retryReloadBtn);

    await waitFor(() => expect(onReadyChange).toHaveBeenLastCalledWith(true));
    expect(screen.getByText('3 prices in 2 categories')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Download' })).toBeEnabled();

    errorSpy.mockRestore();
  });
});
