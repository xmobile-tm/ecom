// @vitest-environment jsdom
/* eslint-disable class-methods-use-this */
import enMessages from '@/i18n/en.json';
import PriceSheet from '@/pages/admin/prices/sheet/PriceSheet';
import type { SheetGridProps } from '@/pages/admin/prices/sheet/SheetGrid';
import type {
  CellChange,
  SheetPrice,
  SheetRate,
} from '@/pages/admin/prices/sheet/types';
import type { UploadDialogProps } from '@/pages/admin/prices/sheet/UploadDialog';
import type { SheetSession } from '@/pages/admin/prices/sheet/useSheetSession';
import type { ExtendedCategory } from '@/pages/lib/types';
import { createTheme, ThemeProvider } from '@mui/material';
import { fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import mockRouter from 'next-router-mock';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { mockUseSheetSession, uploadLoaderMock } = vi.hoisted(() => ({
  mockUseSheetSession: vi.fn<() => SheetSession>(),
  uploadLoaderMock:
    vi.fn<() => Promise<{ default: React.ComponentType<UploadDialogProps> }>>(),
}));

vi.mock('next/dynamic', async (importOriginal) => {
  const actual = await importOriginal<{
    default: typeof import('next/dynamic').default;
  }>();
  return {
    default: (loader: unknown, options: unknown) => {
      if (
        typeof loader === 'function' &&
        loader.toString().includes('UploadDialog')
      ) {
        return actual.default(
          () => uploadLoaderMock(),
          options as Parameters<typeof actual.default>[1],
        );
      }
      return actual.default(
        loader as Parameters<typeof actual.default>[0],
        options as Parameters<typeof actual.default>[1],
      );
    },
  };
});

vi.mock('@/pages/admin/prices/sheet/useSheetSession', () => ({
  useSheetSession: () => mockUseSheetSession(),
}));

vi.mock('@/pages/admin/prices/sheet/SheetGrid', () => {
  class MockSheetGrid {
    props: SheetGridProps;

    constructor(props: SheetGridProps) {
      this.props = props;
    }

    focus() {}

    reveal() {}

    render() {
      return React.createElement('div', { 'data-testid': 'mock-sheet-grid' });
    }
  }
  (MockSheetGrid.prototype as { isReactComponent?: object }).isReactComponent =
    {};
  return { default: MockSheetGrid };
});

const testTheme = createTheme();

const sampleRates: SheetRate[] = [
  { id: 1, name: 'Default', rate: 20, isDefault: true },
];

const sampleCategories: ExtendedCategory[] = [];

const samplePrices: SheetPrice[] = [
  {
    id: 'p1',
    name: 'iPhone 15 Pro',
    price: '100',
    priceInTmt: '2000',
    displayPriceTmt: '2000',
    salePriceTmt: null,
    categoryId: null,
    productId: null,
    dollarRateId: 1,
    outOfStockAt: null,
    createdAt: new Date('2026-01-01T00:00:00Z'),
    updatedAt: new Date('2026-01-01T00:00:00Z'),
    priceCheckedAt: new Date('2026-01-01T00:00:00Z'),
    product: null,
  },
];

function makeSession(overrides: Partial<SheetSession> = {}): SheetSession {
  return {
    status: 'ready',
    prices: samplePrices,
    pricesById: new Map(samplePrices.map((p) => [p.id, p])),
    rates: sampleRates,
    categories: sampleCategories,
    edits: {},
    savedAt: new Date('2026-01-01T10:30:00Z').getTime(),
    dataVersion: 1,
    online: true,
    saving: null,
    queuedCount: 0,
    storageFailed: false,
    needsSignIn: false,
    canUndo: true,
    canRedo: false,
    message: null,
    clearMessage: vi.fn(),
    change: vi.fn<(_changes: CellChange[]) => CellChange[]>(() => []),
    undo: vi.fn(),
    redo: vi.fn(),
    save: vi.fn(),
    refresh: vi.fn(async () => true),
    discardAll: vi.fn(),
    discard: vi.fn(),
    keepMine: vi.fn(),
    keepTheirs: vi.fn(),
    ...overrides,
  };
}

function setDesktopViewport() {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    configurable: true,
    value: (query: string) => {
      const minMatch = query.match(/min-width:\s*([\d.]+)px/);
      const maxMatch = query.match(/max-width:\s*([\d.]+)px/);
      const width = 1280;
      let matches = false;
      if (minMatch && maxMatch) {
        matches =
          width >= parseFloat(minMatch[1]) && width <= parseFloat(maxMatch[1]);
      } else if (minMatch) {
        matches = width >= parseFloat(minMatch[1]);
      } else if (maxMatch) {
        matches = width <= parseFloat(maxMatch[1]);
      }
      return {
        matches,
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      } as unknown as MediaQueryList;
    },
  });
}

describe('PriceSheet UploadChunkFallback', () => {
  beforeEach(() => {
    mockUseSheetSession.mockReset();
    uploadLoaderMock.mockReset();
    window.localStorage.clear();
    mockRouter.locale = 'en';
    mockRouter.setCurrentUrl('/admin/prices/sheet');
    setDesktopViewport();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('dismissing the chunk error snackbar restores shortcuts and lets a later Upload click retry', async () => {
    function MockLoadedUploadDialog({ open }: UploadDialogProps) {
      if (!open) return null;
      return React.createElement(
        'div',
        { 'data-testid': 'loaded-upload-dialog' },
        'Loaded upload dialog',
      );
    }

    uploadLoaderMock
      .mockRejectedValueOnce(new Error('ChunkLoadError'))
      .mockResolvedValueOnce({ default: MockLoadedUploadDialog });

    const session = makeSession();
    mockUseSheetSession.mockReturnValue(session);

    render(
      React.createElement(
        ThemeProvider,
        { theme: testTheme },
        // eslint-disable-next-line react/no-children-prop
        React.createElement(NextIntlClientProvider, {
          locale: 'en',
          messages: enMessages,
          timeZone: 'Asia/Ashgabat',
          children: React.createElement(PriceSheet),
        } as React.ComponentProps<typeof NextIntlClientProvider>),
      ),
    );

    const uploadBtn = screen.getByRole('button', {
      name: enMessages.uploadPrices,
    });
    fireEvent.click(uploadBtn);

    expect(
      await screen.findByText(enMessages.priceSheetNeedsInternet),
    ).toBeInTheDocument();
    expect(uploadLoaderMock).toHaveBeenCalledTimes(1);

    // Dismiss the snackbar (Escape triggers Snackbar onClose).
    fireEvent.keyDown(document, { key: 'Escape', code: 'Escape' });
    expect(
      screen.queryByText(enMessages.priceSheetNeedsInternet),
    ).not.toBeInTheDocument();

    // Keyboard shortcuts must work again because uploadOpen is false.
    fireEvent.keyDown(window, { key: 'z', code: 'KeyZ', ctrlKey: true });
    expect(session.undo).toHaveBeenCalledTimes(1);

    // Clicking Upload again must retry loading the chunk and open the dialog.
    fireEvent.click(uploadBtn);
    expect(
      await screen.findByTestId('loaded-upload-dialog'),
    ).toBeInTheDocument();
    expect(uploadLoaderMock).toHaveBeenCalledTimes(2);
  });
});
