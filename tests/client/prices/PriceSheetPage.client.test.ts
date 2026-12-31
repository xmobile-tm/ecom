// @vitest-environment jsdom
/* eslint-disable class-methods-use-this */
import enMessages from '@/i18n/en.json';
import { baseOf } from '@/lib/priceSheetSave';
import type { AddRateDialogProps } from '@/pages/admin/prices/sheet/AddRateDialog';
import type { RenameRateDialogProps } from '@/pages/admin/prices/sheet/RenameRateDialog';
import type {
  DownloadPanelProps,
  ExportActions,
} from '@/pages/admin/prices/sheet/DownloadPanel';
import PriceSheet, {
  formatSavedTime,
} from '@/pages/admin/prices/sheet/PriceSheet';
import ReviewDialog from '@/pages/admin/prices/sheet/ReviewDialog';
import type { SheetGridProps } from '@/pages/admin/prices/sheet/SheetGrid';
import type {
  CellChange,
  SheetEdit,
  SheetEdits,
  SheetPrice,
  SheetRate,
} from '@/pages/admin/prices/sheet/types';
import type { UploadDialogProps } from '@/pages/admin/prices/sheet/UploadDialog';
import type { SheetSession } from '@/pages/admin/prices/sheet/useSheetSession';
import type { ReviewReason } from '@/pages/admin/prices/sheet/edits';
import type { ExtendedCategory } from '@/pages/lib/types';
import { createTheme, ThemeProvider } from '@mui/material';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import mockRouter from 'next-router-mock';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const {
  mockUseSheetSession,
  mockGridFocus,
  mockGridReveal,
  gridState,
  downloadPanelState,
  uploadDialogState,
  addRateDialogState,
} = vi.hoisted(() => ({
  mockUseSheetSession: vi.fn<() => SheetSession>(),
  mockGridFocus: vi.fn(),
  mockGridReveal: vi.fn(),
  gridState: {
    latestProps: null as SheetGridProps | null,
    renderGrid: null as (() => React.ReactNode) | null,
  },
  downloadPanelState: {
    mountCount: 0,
    latestProps: null as DownloadPanelProps | null,
    shouldThrow: false,
    autoReady: false,
    downloadSpy: vi.fn(async () => {}),
    mailSpy: vi.fn(async () => {}),
  },
  uploadDialogState: {
    mountCount: 0,
    latestProps: null as UploadDialogProps | null,
  },
  addRateDialogState: {
    latestProps: null as AddRateDialogProps | null,
  },
}));

vi.mock('@/pages/admin/prices/sheet/useSheetSession', () => ({
  useSheetSession: () => mockUseSheetSession(),
}));

vi.mock('@/pages/admin/prices/sheet/DownloadPanel', () => ({
  default: function MockDownloadPanel(props: DownloadPanelProps) {
    if (downloadPanelState.shouldThrow) {
      throw new Error('Chunk failed');
    }
    downloadPanelState.latestProps = props;
    React.useEffect(() => {
      downloadPanelState.mountCount += 1;
      const actions: ExportActions = {
        download: downloadPanelState.downloadSpy,
        mail: downloadPanelState.mailSpy,
      };
      props.actionsRef.current = actions;
      if (downloadPanelState.autoReady) {
        props.onReadyChange(true);
      }
      return () => {
        props.actionsRef.current = null;
        props.onReadyChange(false);
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
    return React.createElement(
      'div',
      { 'data-testid': 'mock-download-panel' },
      'Mock Download Panel',
    );
  },
}));

vi.mock('@/pages/admin/prices/sheet/UploadDialog', () => ({
  default: function MockUploadDialog(props: UploadDialogProps) {
    uploadDialogState.latestProps = props;
    React.useEffect(() => {
      uploadDialogState.mountCount += 1;
    }, []);
    if (!props.open) return null;
    return React.createElement(
      'div',
      { 'data-testid': 'mock-upload-dialog' },
      React.createElement(
        'button',
        { type: 'button', onClick: props.onApplied },
        'Trigger upload applied',
      ),
    );
  },
}));

vi.mock('@/pages/admin/prices/sheet/AddRateDialog', () => ({
  default: function MockAddRateDialog(props: AddRateDialogProps) {
    addRateDialogState.latestProps = props;
    if (!props.open) return null;
    return React.createElement(
      'div',
      { 'data-testid': 'mock-add-rate-dialog' },
      React.createElement(
        'button',
        { type: 'button', onClick: props.onAdded },
        'Trigger rate added',
      ),
    );
  },
}));

vi.mock('@/pages/admin/prices/sheet/RenameRateDialog', () => ({
  default: function MockRenameRateDialog(props: RenameRateDialogProps) {
    if (props.rate == null) return null;
    return React.createElement(
      'div',
      { role: 'dialog', 'data-testid': 'mock-rename-rate-dialog' },
      props.rate.name,
    );
  },
}));

vi.mock('@/pages/admin/prices/sheet/SheetGrid', () => {
  class MockSheetGrid {
    props: SheetGridProps;

    constructor(props: SheetGridProps) {
      this.props = props;
    }

    focus() {
      mockGridFocus();
    }

    reveal(row: number, col: number) {
      mockGridReveal(row, col);
    }

    render() {
      gridState.latestProps = this.props;
      return gridState.renderGrid ? gridState.renderGrid() : null;
    }
  }
  (MockSheetGrid.prototype as { isReactComponent?: object }).isReactComponent =
    {};
  return { default: MockSheetGrid };
});

const testTheme = createTheme();

const sampleRates: SheetRate[] = [
  { id: 1, name: 'Default', rate: 20, isDefault: true },
  { id: 2, name: 'Bazar', rate: 21, isDefault: false },
];

const sampleCategories: ExtendedCategory[] = [
  {
    id: 'cat-1',
    slug: 'phones',
    name: JSON.stringify({ en: 'Phones', ru: 'Phones' }),
    imgUrl: null,
    popular: false,
    sortOrder: 0,
    predecessorId: null,
    deletedAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    successorCategories: [
      {
        id: 'cat-2',
        slug: 'apple',
        name: JSON.stringify({ en: 'Apple', ru: 'Apple' }),
        imgUrl: null,
        popular: false,
        sortOrder: 0,
        predecessorId: 'cat-1',
        deletedAt: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    ],
  },
];

function makePrice(
  overrides: Partial<SheetPrice> & { id: string },
): SheetPrice {
  return {
    name: 'Item',
    price: '100',
    priceInTmt: '2000',
    displayPriceTmt: '2000',
    salePriceTmt: null,
    categoryId: 'cat-1',
    productId: null,
    dollarRateId: 1,
    outOfStockAt: null,
    createdAt: new Date('2026-01-01T00:00:00Z'),
    updatedAt: new Date('2026-01-01T00:00:00Z'),
    priceCheckedAt: new Date('2026-01-01T00:00:00Z'),
    product: null,
    ...overrides,
  };
}

const samplePrices: SheetPrice[] = [
  makePrice({
    id: 'p1',
    name: 'iPhone 15 Pro',
    price: '100',
    priceInTmt: '1200',
    displayPriceTmt: '1200',
  }),
  makePrice({
    id: 'p2',
    name: 'iPhone 15 Mini',
    price: '80',
    priceInTmt: '1600',
    displayPriceTmt: '1600',
  }),
];

function makeSession(overrides: Partial<SheetSession> = {}): SheetSession {
  const prices = overrides.prices ?? samplePrices;
  return {
    status: 'ready',
    prices,
    pricesById: new Map(prices.map((p) => [p.id, p])),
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
    canUndo: false,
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

function setViewportWidth(width: number) {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    configurable: true,
    value: (query: string) => {
      const minMatch = query.match(/min-width:\s*([\d.]+)px/);
      const maxMatch = query.match(/max-width:\s*([\d.]+)px/);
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

function renderSheet(session: SheetSession) {
  mockUseSheetSession.mockReturnValue(session);
  return render(
    React.createElement(
      ThemeProvider,
      { theme: testTheme },
      // next-intl types require `children` on props; passing as 3rd arg breaks inference.
      // eslint-disable-next-line react/no-children-prop
      React.createElement(NextIntlClientProvider, {
        locale: 'en',
        messages: enMessages,
        timeZone: 'Asia/Ashgabat',
        children: React.createElement(PriceSheet),
      } as React.ComponentProps<typeof NextIntlClientProvider>),
    ),
  );
}

describe('PriceSheet page', () => {
  beforeEach(() => {
    gridState.latestProps = null;
    gridState.renderGrid = () =>
      React.createElement(
        'div',
        { 'data-testid': 'mock-sheet-grid' },
        React.createElement('input', {
          'data-testid': 'mock-cell-editor',
          'aria-label': 'Cell editor',
        }),
      );
    mockGridFocus.mockReset();
    mockGridReveal.mockReset();
    mockUseSheetSession.mockReset();
    downloadPanelState.mountCount = 0;
    downloadPanelState.latestProps = null;
    downloadPanelState.shouldThrow = false;
    downloadPanelState.autoReady = false;
    downloadPanelState.downloadSpy.mockReset();
    downloadPanelState.mailSpy.mockReset();
    uploadDialogState.mountCount = 0;
    uploadDialogState.latestProps = null;
    addRateDialogState.latestProps = null;
    window.localStorage.clear();
    mockRouter.locale = 'en';
    mockRouter.setCurrentUrl('/admin/prices/sheet');
    setViewportWidth(1280);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('statuses and phone notice', () => {
    it('shows a centered spinner while loading', () => {
      renderSheet(makeSession({ status: 'loading' }));
      expect(screen.getByRole('progressbar')).toBeInTheDocument();
      expect(screen.queryByTestId('mock-sheet-grid')).not.toBeInTheDocument();
    });

    it('redirects to /user/signin when signedOut', async () => {
      const replaceSpy = vi.spyOn(mockRouter, 'replace');
      renderSheet(makeSession({ status: 'signedOut' }));
      await waitFor(() => {
        expect(replaceSpy).toHaveBeenCalledWith('/user/signin');
      });
      expect(replaceSpy).toHaveBeenCalledTimes(1);
    });

    it('redirects to / when denied', async () => {
      const replaceSpy = vi.spyOn(mockRouter, 'replace');
      renderSheet(makeSession({ status: 'denied' }));
      await waitFor(() => {
        expect(replaceSpy).toHaveBeenCalledWith('/');
      });
      expect(replaceSpy).toHaveBeenCalledTimes(1);
    });

    it('shows busy message with Try again button', () => {
      renderSheet(makeSession({ status: 'busy' }));
      expect(screen.getByText(enMessages.priceSheetBusy)).toBeInTheDocument();
      expect(
        screen.getByRole('button', { name: enMessages.priceSheetTryAgain }),
      ).toBeInTheDocument();
    });

    it('shows empty offline message and calls refresh on Try again', () => {
      const session = makeSession({ status: 'empty', online: false });
      renderSheet(session);
      expect(
        screen.getByText(enMessages.priceSheetEmptyOffline),
      ).toBeInTheDocument();
      fireEvent.click(
        screen.getByRole('button', { name: enMessages.priceSheetTryAgain }),
      );
      expect(session.refresh).toHaveBeenCalledTimes(1);
    });

    it('shows only phone notice and link to /admin/prices/update under md', () => {
      setViewportWidth(480);
      renderSheet(makeSession({ status: 'ready' }));
      expect(screen.getByText(enMessages.priceSheetPhone)).toBeInTheDocument();
      const link = screen.getByRole('link', { name: enMessages.updatePrices });
      expect(link).toHaveAttribute('href', '/admin/prices/update');
      expect(screen.queryByTestId('mock-sheet-grid')).not.toBeInTheDocument();
    });
  });

  describe('Save with every change blocked', () => {
    it('opens the list of problems instead of doing nothing', () => {
      const session = makeSession({
        edits: {
          p1: {
            id: 'p1',
            base: baseOf(samplePrices[0]),
            patch: { price: '105' },
            notice: 'conflict',
          },
        },
      });
      renderSheet(session);
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

      fireEvent.keyDown(window, { key: 's', code: 'KeyS', ctrlKey: true });

      expect(screen.getByRole('dialog')).toBeInTheDocument();
      expect(session.save).not.toHaveBeenCalled();
    });
  });

  describe('phone', () => {
    it('offers download and upload without loading the sheet session', async () => {
      setViewportWidth(480);
      renderSheet(makeSession({ status: 'ready' }));

      expect(mockUseSheetSession).not.toHaveBeenCalled();
      expect(
        await screen.findByTestId('mock-download-panel'),
      ).toBeInTheDocument();
      fireEvent.click(
        screen.getByRole('button', { name: enMessages.uploadPrices }),
      );
      expect(
        await screen.findByTestId('mock-upload-dialog'),
      ).toBeInTheDocument();
    });
  });

  describe('Ctrl+S with and without review', () => {
    it('saves directly on Ctrl+S when no review reasons apply (works with non-Latin key)', () => {
      const edit: SheetEdit = {
        id: 'p1',
        base: baseOf(samplePrices[0]),
        patch: { price: '105', priceInTmt: '1260', displayPriceTmt: '1260' },
      };
      const session = makeSession({ edits: { p1: edit } });
      renderSheet(session);

      const ev = new KeyboardEvent('keydown', {
        key: 'ы',
        code: 'KeyS',
        ctrlKey: true,
        cancelable: true,
      });
      window.dispatchEvent(ev);

      expect(ev.defaultPrevented).toBe(true);
      expect(session.save).toHaveBeenCalledTimes(1);
      expect(
        screen.queryByText(enMessages.priceSheetReviewTitle),
      ).not.toBeInTheDocument();
    });

    it('opens ReviewDialog on Ctrl+S for a big price change and saves after confirmation', () => {
      const edit: SheetEdit = {
        id: 'p1',
        base: baseOf(samplePrices[0]),
        patch: { price: '200', priceInTmt: '4000', displayPriceTmt: '4000' },
      };
      const session = makeSession({ edits: { p1: edit } });
      renderSheet(session);

      fireEvent.keyDown(window, { key: 's', code: 'KeyS', ctrlKey: true });

      expect(session.save).not.toHaveBeenCalled();
      expect(
        screen.getByText(enMessages.priceSheetReviewTitle),
      ).toBeInTheDocument();
      expect(screen.getByText('iPhone 15 Pro')).toBeInTheDocument();
      expect(
        screen.getByText(enMessages.priceBulkBigChange),
      ).toBeInTheDocument();

      const cancelButton = screen.getByRole('button', {
        name: enMessages.cancel,
      });
      const saveAllButton = screen.getByRole('button', {
        name: enMessages.priceSheetSaveAll,
      });
      expect(cancelButton).toHaveFocus();
      expect(saveAllButton).not.toHaveFocus();

      fireEvent.click(saveAllButton);
      expect(session.save).toHaveBeenCalledTimes(1);
    });

    it('renders shown price and sale price columns in ReviewDialog', () => {
      const reasons: ReviewReason[] = [
        {
          id: 'p1',
          big: true,
          saleEnds: false,
          fromTmt: '1200',
          toTmt: '2400',
          fromUsd: '60',
          toUsd: '120',
          fromShown: '1200',
          toShown: '2400',
          fromSale: null,
          toSale: null,
        },
        {
          id: 'p2',
          big: false,
          saleEnds: true,
          fromTmt: '1600',
          toTmt: '2000',
          fromUsd: '80',
          toUsd: '100',
          fromShown: '1600',
          toShown: '2000',
          fromSale: '1500',
          toSale: null,
        },
        {
          id: 'p3',
          big: true,
          saleEnds: false,
          fromTmt: '1000',
          toTmt: '1800',
          fromUsd: '50',
          toUsd: '90',
          fromShown: '1000',
          toShown: '1800',
          fromSale: null,
          toSale: '1500',
        },
      ];
      const pricesById = new Map<string, SheetPrice>([
        ['p1', samplePrices[0]],
        ['p2', samplePrices[1]],
        ['p3', makePrice({ id: 'p3', name: 'Cable' })],
      ]);

      render(
        React.createElement(
          ThemeProvider,
          { theme: testTheme },
          // eslint-disable-next-line react/no-children-prop
          React.createElement(NextIntlClientProvider, {
            locale: 'en',
            messages: enMessages,
            timeZone: 'Asia/Ashgabat',
            children: React.createElement(ReviewDialog, {
              open: true,
              reasons: reasons as never,
              pricesById,
              edits: {},
              onCancel: vi.fn(),
              onConfirm: vi.fn(),
            }),
          } as React.ComponentProps<typeof NextIntlClientProvider>),
        ),
      );

      const headers = screen.getAllByRole('columnheader');
      expect(headers.map((h) => h.textContent)).toEqual([
        enMessages.priceColumnName,
        'MANAT',
        'USD',
        enMessages.priceColumnDisplay,
        enMessages.salePrice,
        '',
      ]);
      expect(headers[3]).toHaveClass('MuiTableCell-alignRight');
      expect(headers[4]).toHaveClass('MuiTableCell-alignRight');

      const bodyRows = screen.getAllByRole('row').slice(1);
      const cells0 = within(bodyRows[0]).getAllByRole('cell');
      expect(cells0[3]).toHaveTextContent('1200 → 2400');
      expect(cells0[3]).toHaveClass('MuiTableCell-alignRight');
      expect(cells0[4].textContent).toBe('');
      expect(cells0[4]).toHaveClass('MuiTableCell-alignRight');

      const cells1 = within(bodyRows[1]).getAllByRole('cell');
      expect(cells1[3]).toHaveTextContent('1600 → 2000');
      expect(cells1[4]).toHaveTextContent('1500 → —');

      const cells2 = within(bodyRows[2]).getAllByRole('cell');
      expect(cells2[3]).toHaveTextContent('1000 → 1800');
      expect(cells2[4]).toHaveTextContent('— → 1500');
    });

    it('does not save on Ctrl+S while the rename rate dialog is open', () => {
      const edit: SheetEdit = {
        id: 'p1',
        base: baseOf(samplePrices[0]),
        patch: { price: '105', priceInTmt: '1260', displayPriceTmt: '1260' },
      };
      const session = makeSession({ edits: { p1: edit } });
      renderSheet(session);

      const renameButtons = screen.getAllByRole('button', {
        name: enMessages.renameRate,
      });
      fireEvent.click(renameButtons[0]);
      expect(screen.getByRole('dialog')).toBeInTheDocument();

      fireEvent.keyDown(window, { key: 's', code: 'KeyS', ctrlKey: true });
      expect(session.save).not.toHaveBeenCalled();
    });

    it('blurs the grid cell editor before saving on Ctrl+S', async () => {
      const edit: SheetEdit = {
        id: 'p1',
        base: baseOf(samplePrices[0]),
        patch: { name: 'iPhone 15 Pro Max' },
      };
      const session = makeSession({ edits: { p1: edit } });
      renderSheet(session);

      const editor = screen.getByTestId('mock-cell-editor');
      editor.focus();
      const blurSpy = vi.spyOn(editor, 'blur');

      fireEvent.keyDown(window, { key: 's', code: 'KeyS', ctrlKey: true });

      expect(blurSpy).toHaveBeenCalledTimes(1);
      await waitFor(() => {
        expect(session.save).toHaveBeenCalledTimes(1);
      });
    });

    it('keeps browser undo inside toolbar search input but undoes grid edits elsewhere', () => {
      const session = makeSession({ canUndo: true });
      renderSheet(session);

      const filterInput = screen.getByPlaceholderText(enMessages.search);
      filterInput.focus();
      fireEvent.keyDown(window, { key: 'z', code: 'KeyZ', ctrlKey: true });
      expect(session.undo).not.toHaveBeenCalled();

      filterInput.blur();
      fireEvent.keyDown(window, { key: 'z', code: 'KeyZ', ctrlKey: true });
      expect(session.undo).toHaveBeenCalledTimes(1);
    });
  });

  describe('Ctrl+Z in the grid cell editor', () => {
    it('leaves undo to the browser while a cell is being typed in', () => {
      const session = makeSession({ canUndo: true });
      renderSheet(session);

      screen.getByTestId('mock-cell-editor').focus();
      fireEvent.keyDown(window, { key: 'z', code: 'KeyZ', ctrlKey: true });
      fireEvent.keyDown(window, { key: 'y', code: 'KeyY', ctrlKey: true });

      expect(session.undo).not.toHaveBeenCalled();
      expect(session.redo).not.toHaveBeenCalled();
    });

    it('undoes the sheet when the focused cell editor is hidden', () => {
      const session = makeSession({ canUndo: true });
      renderSheet(session);

      const editor = screen.getByTestId('mock-cell-editor');
      editor.style.opacity = '0';
      editor.focus();
      fireEvent.keyDown(window, { key: 'z', code: 'KeyZ', ctrlKey: true });

      expect(session.undo).toHaveBeenCalledTimes(1);
    });
  });

  describe('Find and Replace', () => {
    it('replaces only USD on a row where USD and manat both match', () => {
      const session = makeSession();
      renderSheet(session);

      fireEvent.keyDown(window, { key: 'h', code: 'KeyH', ctrlKey: true });
      fireEvent.change(screen.getByPlaceholderText(enMessages.priceSheetFind), {
        target: { value: '0' },
      });
      fireEvent.change(
        screen.getByPlaceholderText(enMessages.priceSheetReplaceWith),
        { target: { value: '1' } },
      );
      fireEvent.click(
        screen.getByRole('button', { name: enMessages.priceSheetReplaceAll }),
      );

      const changes = vi.mocked(session.change).mock.calls[0][0];
      const usdIds = changes.filter((c) => c.field === 'usd').map((c) => c.id);
      expect(usdIds.length).toBeGreaterThan(0);
      expect(
        changes.filter(
          (c) =>
            usdIds.includes(c.id) &&
            (c.field === 'tmt' || c.field === 'display'),
        ),
      ).toEqual([]);
    });

    it('finds un-separated raw numbers, navigates matches, and closes on Escape returning focus', () => {
      const session = makeSession();
      renderSheet(session);

      fireEvent.keyDown(window, { key: 'f', code: 'KeyF', ctrlKey: true });
      const findInput = screen.getByPlaceholderText(enMessages.priceSheetFind);
      fireEvent.change(findInput, { target: { value: '1200' } });

      expect(gridState.latestProps?.highlight.length).toBeGreaterThan(0);
      expect(mockGridReveal).toHaveBeenCalled();
      expect(screen.getByText(/1 \/ \d+/)).toBeInTheDocument();

      fireEvent.keyDown(findInput, { key: 'Escape', code: 'Escape' });
      expect(
        screen.queryByPlaceholderText(enMessages.priceSheetFind),
      ).not.toBeInTheDocument();
      expect(mockGridFocus).toHaveBeenCalled();
    });

    it('applies Replace All as a single session.change call', () => {
      const session = makeSession();
      renderSheet(session);

      fireEvent.keyDown(window, { key: 'h', code: 'KeyH', ctrlKey: true });

      const findInput = screen.getByPlaceholderText(enMessages.priceSheetFind);
      const replaceInput = screen.getByPlaceholderText(
        enMessages.priceSheetReplaceWith,
      );

      fireEvent.change(findInput, { target: { value: 'iPhone 15' } });
      fireEvent.change(replaceInput, { target: { value: 'iPhone 16' } });
      expect(screen.getByText('1 / 2')).toBeInTheDocument();

      fireEvent.click(
        screen.getByRole('button', { name: enMessages.priceSheetReplaceAll }),
      );

      expect(session.change).toHaveBeenCalledTimes(1);
      expect(session.change).toHaveBeenCalledWith([
        { id: 'p2', field: 'name', value: 'iPhone 16 Mini' },
        { id: 'p1', field: 'name', value: 'iPhone 16 Pro' },
      ]);
    });

    it('keeps focus in find input while typing and never focuses the grid until closed', () => {
      const session = makeSession();
      renderSheet(session);

      fireEvent.keyDown(window, { key: 'h', code: 'KeyH', ctrlKey: true });
      const findInput = screen.getByPlaceholderText(enMessages.priceSheetFind);
      expect(document.activeElement).toBe(findInput);

      for (const value of ['i', 'iP', 'iPh', 'iPho', 'iPhone']) {
        fireEvent.change(findInput, { target: { value } });
        expect(document.activeElement).toBe(findInput);
      }

      expect(mockGridReveal).toHaveBeenCalled();
      expect(mockGridFocus).not.toHaveBeenCalled();

      fireEvent.keyDown(findInput, { key: 'Enter' });
      expect(document.activeElement).toBe(findInput);
      expect(mockGridFocus).not.toHaveBeenCalled();

      fireEvent.click(
        screen.getByRole('button', { name: enMessages.priceSheetNext }),
      );
      fireEvent.click(
        screen.getByRole('button', { name: enMessages.priceSheetPrevious }),
      );
      expect(mockGridFocus).not.toHaveBeenCalled();

      fireEvent.keyDown(findInput, { key: 'Escape', code: 'Escape' });
      expect(
        screen.queryByPlaceholderText(enMessages.priceSheetFind),
      ).not.toBeInTheDocument();
      expect(mockGridFocus).toHaveBeenCalledTimes(1);
    });

    it('closes the find bar on the first Escape press from any control inside it', () => {
      const session = makeSession();
      renderSheet(session);

      fireEvent.keyDown(window, { key: 'f', code: 'KeyF', ctrlKey: true });
      const findInput = screen.getByPlaceholderText(enMessages.priceSheetFind);
      fireEvent.change(findInput, { target: { value: 'iPhone' } });

      const nextButton = screen.getByRole('button', {
        name: enMessages.priceSheetNext,
      });
      nextButton.focus();
      fireEvent.keyDown(nextButton, { key: 'Escape', code: 'Escape' });

      expect(
        screen.queryByPlaceholderText(enMessages.priceSheetFind),
      ).not.toBeInTheDocument();
      expect(mockGridFocus).toHaveBeenCalledTimes(1);
    });

    it('advances after Replace One when the replacement still matches, and keeps index when it does not', () => {
      const session = makeSession();
      renderSheet(session);

      fireEvent.keyDown(window, { key: 'h', code: 'KeyH', ctrlKey: true });
      const findInput = screen.getByPlaceholderText(enMessages.priceSheetFind);
      const replaceInput = screen.getByPlaceholderText(
        enMessages.priceSheetReplaceWith,
      );
      const replaceBtn = screen.getByRole('button', {
        name: enMessages.priceSheetReplace,
      });

      fireEvent.change(findInput, { target: { value: 'iPhone' } });
      fireEvent.change(replaceInput, { target: { value: 'New iPhone' } });
      expect(screen.getByText('1 / 2')).toBeInTheDocument();

      mockGridReveal.mockClear();
      fireEvent.click(replaceBtn);
      expect(session.change).toHaveBeenCalledWith([
        { id: 'p2', field: 'name', value: 'New iPhone 15 Mini' },
      ]);
      expect(screen.getByText('2 / 2')).toBeInTheDocument();
      expect(mockGridReveal).toHaveBeenCalledTimes(1);

      fireEvent.change(findInput, { target: { value: '15' } });
      fireEvent.change(replaceInput, { target: { value: '16' } });
      expect(screen.getByText('1 / 2')).toBeInTheDocument();

      mockGridReveal.mockClear();
      fireEvent.click(replaceBtn);
      expect(session.change).toHaveBeenLastCalledWith([
        { id: 'p2', field: 'name', value: 'iPhone 16 Mini' },
      ]);
      expect(screen.getByText('1 / 2')).toBeInTheDocument();
      expect(mockGridReveal).not.toHaveBeenCalled();
    });
  });

  describe('PickMenu', () => {
    it('applies picked category to all given ids in one change and refocuses grid', () => {
      const session = makeSession();
      renderSheet(session);

      act(() => {
        gridState.latestProps?.onPick('category', ['p1', 'p2'], {
          x: 100,
          y: 120,
          width: 180,
          height: 28,
        });
      });

      const dialog = screen.getByRole('listbox');
      expect(
        within(dialog).getByText(enMessages.noCategory),
      ).toBeInTheDocument();
      expect(within(dialog).getByText('Apple')).toBeInTheDocument();

      const searchInput = screen
        .getAllByPlaceholderText(enMessages.search)
        .at(-1)!;
      fireEvent.change(searchInput, { target: { value: 'Apple' } });
      fireEvent.keyDown(searchInput, { key: 'Enter' });

      expect(session.change).toHaveBeenCalledTimes(1);
      expect(session.change).toHaveBeenCalledWith([
        { id: 'p1', field: 'category', value: 'cat-2' },
        { id: 'p2', field: 'category', value: 'cat-2' },
      ]);
      expect(mockGridFocus).toHaveBeenCalled();
    });

    it('ignores repeat Enter while still preventing default', () => {
      const session = makeSession();
      renderSheet(session);

      act(() => {
        gridState.latestProps?.onPick('category', ['p1'], {
          x: 100,
          y: 120,
          width: 180,
          height: 28,
        });
      });

      const searchInput = screen
        .getAllByPlaceholderText(enMessages.search)
        .at(-1)!;
      fireEvent.keyDown(searchInput, { key: 'ArrowDown' });

      const repeatEv = new KeyboardEvent('keydown', {
        key: 'Enter',
        repeat: true,
        bubbles: true,
        cancelable: true,
      });
      searchInput.dispatchEvent(repeatEv);

      expect(repeatEv.defaultPrevented).toBe(true);
      expect(session.change).not.toHaveBeenCalled();
      expect(screen.getByRole('listbox')).toBeInTheDocument();
    });

    it('highlights nothing on mixed values, ignores Enter at -1, navigates from -1, and restores opening highlight when search clears', () => {
      const prices = [
        makePrice({ id: 'p1', name: 'A', categoryId: 'cat-1' }),
        makePrice({ id: 'p2', name: 'B', categoryId: 'cat-2' }),
      ];
      const session = makeSession({ prices });
      renderSheet(session);

      act(() => {
        gridState.latestProps?.onPick('category', ['p1', 'p2'], {
          x: 100,
          y: 120,
          width: 180,
          height: 28,
        });
      });

      const listbox = screen.getByRole('listbox');
      const getOptions = () => within(listbox).getAllByRole('option');
      expect(
        getOptions().every(
          (opt) => opt.getAttribute('aria-selected') === 'false',
        ),
      ).toBe(true);

      const searchInput = screen
        .getAllByPlaceholderText(enMessages.search)
        .at(-1)!;
      fireEvent.keyDown(searchInput, { key: 'Enter' });
      expect(session.change).not.toHaveBeenCalled();
      expect(screen.getByRole('listbox')).toBeInTheDocument();

      fireEvent.keyDown(searchInput, { key: 'ArrowUp' });
      expect(getOptions().at(-1)).toHaveAttribute('aria-selected', 'true');

      fireEvent.change(searchInput, { target: { value: 'Pho' } });
      expect(within(listbox).getAllByRole('option')[0]).toHaveAttribute(
        'aria-selected',
        'true',
      );

      fireEvent.change(searchInput, { target: { value: '' } });
      expect(
        getOptions().every(
          (opt) => opt.getAttribute('aria-selected') === 'false',
        ),
      ).toBe(true);

      fireEvent.keyDown(searchInput, { key: 'ArrowDown' });
      expect(getOptions()[0]).toHaveAttribute('aria-selected', 'true');
    });

    it('highlights the shared current value and only closes when choosing it', () => {
      const scrollSpy = vi.fn();
      const origScroll = HTMLElement.prototype.scrollIntoView;
      HTMLElement.prototype.scrollIntoView = scrollSpy;
      try {
        const prices = [
          makePrice({
            id: 'p1',
            name: 'A',
            categoryId: 'cat-1',
            dollarRateId: null,
          }),
          makePrice({
            id: 'p2',
            name: 'B',
            categoryId: 'cat-1',
            dollarRateId: 1,
          }),
        ];
        const session = makeSession({ prices });
        renderSheet(session);

        act(() => {
          gridState.latestProps?.onPick('category', ['p1', 'p2'], {
            x: 100,
            y: 120,
            width: 180,
            height: 28,
          });
        });

        const listbox = screen.getByRole('listbox');
        const options = within(listbox).getAllByRole('option');
        expect(options[1]).toHaveAttribute('aria-selected', 'true');
        expect(scrollSpy).toHaveBeenCalledWith({ block: 'nearest' });

        scrollSpy.mockClear();
        fireEvent.mouseEnter(options[2]);
        expect(scrollSpy).not.toHaveBeenCalled();

        fireEvent.keyDown(
          screen.getAllByPlaceholderText(enMessages.search).at(-1)!,
          { key: 'ArrowUp' },
        );
        expect(scrollSpy).toHaveBeenCalledWith({ block: 'nearest' });

        fireEvent.click(options[1]);
        expect(session.change).not.toHaveBeenCalled();
        expect(screen.queryByRole('listbox')).not.toBeInTheDocument();

        act(() => {
          gridState.latestProps?.onPick('rate', ['p1', 'p2'], {
            x: 100,
            y: 120,
            width: 180,
            height: 28,
          });
        });
        const rateOptions = within(screen.getByRole('listbox')).getAllByRole(
          'option',
        );
        expect(rateOptions[0]).toHaveAttribute('aria-selected', 'true');
        fireEvent.keyDown(
          screen.getAllByPlaceholderText(enMessages.search).at(-1)!,
          { key: 'Enter' },
        );
        expect(session.change).not.toHaveBeenCalled();
        expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
      } finally {
        HTMLElement.prototype.scrollIntoView = origScroll;
      }
    });

    it('keeps search text when rates refresh while open', () => {
      const session = makeSession();
      const { rerender } = renderSheet(session);

      act(() => {
        gridState.latestProps?.onPick('rate', ['p1'], {
          x: 100,
          y: 120,
          width: 180,
          height: 28,
        });
      });

      const searchInput = screen
        .getAllByPlaceholderText(enMessages.search)
        .at(-1)!;
      fireEvent.change(searchInput, { target: { value: 'Baz' } });
      expect(searchInput).toHaveValue('Baz');

      const refreshedSession = makeSession({
        rates: [
          ...sampleRates,
          { id: 3, name: 'VIP', rate: 22, isDefault: false },
        ],
      });
      mockUseSheetSession.mockReturnValue(refreshedSession);
      rerender(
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

      expect(
        screen.getAllByPlaceholderText(enMessages.search).at(-1),
      ).toHaveValue('Baz');
    });
  });

  describe('AttentionDialog and conflicts', () => {
    it('renders conflict diff and calls keepMine / keepTheirs / discard', () => {
      const p1 = samplePrices[0];
      const p2 = samplePrices[1];
      const theirs = { ...baseOf(p1), price: '110', priceInTmt: '2200' };
      const edits: SheetEdits = {
        p1: {
          id: 'p1',
          base: baseOf(p1),
          patch: { price: '125', priceInTmt: '2500', displayPriceTmt: '2500' },
          notice: 'conflict',
          theirs,
        },
        p2: {
          id: 'p2',
          base: baseOf(p2),
          patch: { name: 'Deleted item' },
          notice: 'missing',
        },
      };
      const session = makeSession({
        edits,
        message: { key: 'needsAttention', count: 2 },
      });
      renderSheet(session);

      expect(
        screen.getByText(enMessages.priceSheetConflictTitle),
      ).toBeInTheDocument();
      expect(screen.getByText('125')).toBeInTheDocument();
      expect(screen.getByText('110')).toBeInTheDocument();

      fireEvent.click(
        screen.getByRole('button', { name: enMessages.priceSheetMine }),
      );
      expect(session.keepMine).toHaveBeenCalledWith('p1');

      fireEvent.click(
        screen.getByRole('button', { name: enMessages.priceSheetTheirs }),
      );
      expect(session.keepTheirs).toHaveBeenCalledWith('p1');

      expect(
        screen.getByText(enMessages.priceSheetMissing),
      ).toBeInTheDocument();
      const dialog = screen.getByRole('dialog');
      fireEvent.click(
        within(dialog).getByRole('button', { name: enMessages.discard }),
      );
      expect(session.discard).toHaveBeenCalledWith(['p2']);
    });

    it('treats choiceGone as not sendable and shows its notice with Discard in AttentionDialog', () => {
      const p1 = samplePrices[0];
      const edits: SheetEdits = {
        p1: {
          id: 'p1',
          base: baseOf(p1),
          patch: { dollarRateId: 99 },
          notice: 'choiceGone',
        },
      };
      const session = makeSession({
        edits,
        message: { key: 'needsAttention', count: 1 },
      });
      renderSheet(session);

      fireEvent.keyDown(window, { key: 's', code: 'KeyS', ctrlKey: true });
      expect(session.save).not.toHaveBeenCalled();

      expect(
        screen.getByText(enMessages.priceSheetChoiceGone),
      ).toBeInTheDocument();
      const dialog = screen.getByRole('dialog');
      fireEvent.click(
        within(dialog).getByRole('button', { name: enMessages.discard }),
      );
      expect(session.discard).toHaveBeenCalledWith(['p1']);
    });
  });

  describe('Messages and invalid feedback', () => {
    it('shows snackbar for saved, invalid input, and skipped cells', () => {
      const session = makeSession({
        message: { key: 'saved', count: 3 },
        change: vi.fn<(_changes: CellChange[]) => CellChange[]>(() => [
          { id: 'p1', field: 'usd', value: -5 },
        ]),
      });
      renderSheet(session);

      expect(screen.getByText('Prices saved: 3')).toBeInTheDocument();
      expect(session.clearMessage).toHaveBeenCalled();

      act(() => {
        gridState.latestProps?.onInvalid('abc');
      });
      expect(screen.getByText('"abc" is not a price')).toBeInTheDocument();

      act(() => {
        gridState.latestProps?.onChange([
          { id: 'p1', field: 'usd', value: -5 },
        ]);
      });
      expect(
        screen.getByText('1 cell was skipped because the value was not valid'),
      ).toBeInTheDocument();
    });
  });

  describe('formatSavedTime and status bar timestamp', () => {
    it('formats today as HH:mm and other days as DD.MM.YYYY HH:mm', () => {
      const now = new Date(2026, 4, 15, 16, 0);
      const todayTs = new Date(2026, 4, 15, 9, 5).getTime();
      const earlierTs = new Date(2025, 3, 7, 14, 8).getTime();

      expect(formatSavedTime(todayTs, now)).toBe('09:05');
      expect(formatSavedTime(earlierTs, now)).toBe('07.04.2025 14:08');

      const todayLocal = new Date();
      todayLocal.setHours(8, 7, 0, 0);
      const { unmount } = renderSheet(
        makeSession({ savedAt: todayLocal.getTime() }),
      );
      expect(screen.getByText('Prices as of 08:07')).toBeInTheDocument();
      unmount();

      renderSheet(makeSession({ savedAt: earlierTs }));
      expect(
        screen.getByText('Prices as of 07.04.2025 14:08'),
      ).toBeInTheDocument();
    });
  });

  describe('SheetToolbar selects and selection summary', () => {
    it('renders accessible placeholder labels on filter selects and filters rows', () => {
      renderSheet(makeSession());

      const categorySelect = screen.getByRole('combobox', {
        name: enMessages.category,
      });
      const onlySelect = screen.getByRole('combobox', {
        name: enMessages.all,
      });
      const rateSelect = screen.getByRole('combobox', {
        name: enMessages.rate,
      });

      expect(categorySelect).toHaveTextContent(enMessages.category);
      expect(onlySelect).toHaveTextContent(enMessages.all);
      expect(rateSelect).toHaveTextContent(enMessages.rate);

      fireEvent.mouseDown(rateSelect);
      const listbox = screen.getByRole('listbox');
      fireEvent.click(within(listbox).getByText('Bazar (21)'));
      expect(rateSelect).toHaveTextContent('Bazar (21)');
      expect(gridState.latestProps?.rows).toEqual([]);
    });

    it('includes prices with no assigned rate when filtering by the default rate', () => {
      const prices = [
        makePrice({ id: 'p1', name: 'No Rate Item', dollarRateId: null }),
        makePrice({ id: 'p2', name: 'Bazar Item', dollarRateId: 2 }),
      ];
      renderSheet(makeSession({ prices }));

      const rateSelect = screen.getByRole('combobox', {
        name: enMessages.rate,
      });
      fireEvent.mouseDown(rateSelect);
      const listbox = screen.getByRole('listbox');
      fireEvent.click(within(listbox).getByText('Default (20)'));

      expect(
        gridState.latestProps?.rows.flatMap((r) =>
          r.kind === 'price' ? [r.id] : [],
        ),
      ).toEqual(['p1']);
    });

    it('updates status bar selection info and ignores equal updates', () => {
      renderSheet(makeSession());

      act(() => {
        gridState.latestProps?.onSelectionChange?.({
          ids: ['p1'],
          count: 2,
          sum: 1200,
        });
      });
      expect(screen.getByText('Selected: 2')).toBeInTheDocument();
      expect(screen.getByText('Sum: 1,200')).toBeInTheDocument();

      act(() => {
        gridState.latestProps?.onSelectionChange?.({
          ids: ['p1'],
          count: 2,
          sum: 1200,
        });
      });
      expect(screen.getByText('Selected: 2')).toBeInTheDocument();
      expect(screen.getByText('Sum: 1,200')).toBeInTheDocument();
    });
  });

  describe('Sidebar tabs, toolbar export/upload buttons, and dialogs', () => {
    it('opens the Download tab first when Download is clicked, keeps panel mounted, then runs actions directly once ready', async () => {
      const session = makeSession({ savedAt: 123456789, dataVersion: 7 });
      renderSheet(session);

      // Nothing lazy is mounted on sheet open.
      expect(downloadPanelState.mountCount).toBe(0);
      expect(uploadDialogState.mountCount).toBe(0);

      const ratesTab = screen.getByRole('tab', { name: enMessages.rate });
      const downloadTab = screen.getByRole('tab', {
        name: enMessages.priceSheetDownload,
      });
      expect(ratesTab).toHaveAttribute('aria-selected', 'true');
      expect(downloadTab).toHaveAttribute('aria-selected', 'false');

      const header = screen.getByRole('banner');
      const toolbarDownloadBtn = within(header).getByRole('button', {
        name: enMessages.priceSheetDownload,
      });
      const toolbarMailBtn = within(header).getByRole('button', {
        name: enMessages.priceSheetSendMail,
      });

      // Clicking Download before panel is ready opens the Download tab first.
      fireEvent.click(toolbarDownloadBtn);
      expect(downloadTab).toHaveAttribute('aria-selected', 'true');
      expect(downloadPanelState.downloadSpy).not.toHaveBeenCalled();

      await screen.findByTestId('mock-download-panel');
      expect(downloadPanelState.mountCount).toBe(1);
      expect(downloadPanelState.latestProps?.version).toBe(7);
      expect(downloadPanelState.latestProps?.unsaved).toBe(false);

      // Report ready from DownloadPanel, then switch back to Rates tab.
      act(() => {
        downloadPanelState.latestProps?.onReadyChange(true);
      });
      fireEvent.click(ratesTab);
      expect(ratesTab).toHaveAttribute('aria-selected', 'true');
      // Panel stays mounted (hidden with CSS) after switching away.
      expect(screen.getByTestId('mock-download-panel')).toBeInTheDocument();
      expect(downloadPanelState.mountCount).toBe(1);

      // Now toolbar Download and Send as mail invoke actionsRef directly.
      fireEvent.click(toolbarDownloadBtn);
      expect(downloadPanelState.downloadSpy).toHaveBeenCalledTimes(1);
      expect(ratesTab).toHaveAttribute('aria-selected', 'true');

      fireEvent.click(toolbarMailBtn);
      expect(downloadPanelState.mailSpy).toHaveBeenCalledTimes(1);
    });

    it('shows Needs internet while DownloadPanel has no offline copy', async () => {
      renderSheet(makeSession({ online: false }));

      const downloadTab = screen.getByRole('tab', {
        name: enMessages.priceSheetDownload,
      });
      fireEvent.click(downloadTab);

      expect(
        screen.getByText(enMessages.priceSheetNeedsInternet),
      ).toBeInTheDocument();
      await screen.findByTestId('mock-download-panel');
      expect(downloadPanelState.mountCount).toBe(1);
    });

    it('handles a DownloadPanel load/render failure without crashing the sheet', async () => {
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      downloadPanelState.shouldThrow = true;

      renderSheet(makeSession({ online: true }));

      fireEvent.click(
        screen.getByRole('tab', { name: enMessages.priceSheetDownload }),
      );

      expect(
        await screen.findByText(enMessages.priceSheetNeedsInternet),
      ).toBeInTheDocument();
      expect(screen.getByTestId('mock-sheet-grid')).toBeInTheDocument();
      errorSpy.mockRestore();
    });

    it('disables Upload when there are unsaved changes, queued edits, saving, or offline', () => {
      const edit: SheetEdit = {
        id: 'p1',
        base: baseOf(samplePrices[0]),
        patch: { name: 'Edited' },
      };

      const { unmount: u1 } = renderSheet(makeSession({ edits: { p1: edit } }));
      expect(
        screen.getByRole('button', { name: enMessages.uploadPrices }),
      ).toBeDisabled();
      u1();

      const { unmount: u2 } = renderSheet(makeSession({ queuedCount: 1 }));
      expect(
        screen.getByRole('button', { name: enMessages.uploadPrices }),
      ).toBeDisabled();
      u2();

      const { unmount: u3 } = renderSheet(
        makeSession({ saving: { done: 0, total: 2 } }),
      );
      expect(
        screen.getByRole('button', { name: enMessages.uploadPrices }),
      ).toBeDisabled();
      u3();

      renderSheet(makeSession({ online: false }));
      expect(
        screen.getByRole('button', { name: enMessages.uploadPrices }),
      ).toBeDisabled();
    });

    it('mounts UploadDialog only on first open and refreshes session when upload is applied', async () => {
      const session = makeSession();
      renderSheet(session);

      expect(uploadDialogState.mountCount).toBe(0);

      const uploadBtn = screen.getByRole('button', {
        name: enMessages.uploadPrices,
      });
      expect(uploadBtn).toBeEnabled();

      fireEvent.click(uploadBtn);

      await screen.findByTestId('mock-upload-dialog');
      expect(uploadDialogState.mountCount).toBe(1);

      fireEvent.click(
        screen.getByRole('button', { name: 'Trigger upload applied' }),
      );
      expect(session.refresh).toHaveBeenCalledTimes(1);
    });

    it('supports Add rate in Rates tab (disabled offline) and refreshes session when added', () => {
      const offlineSession = makeSession({ online: false });
      const { unmount } = renderSheet(offlineSession);
      expect(
        screen.getByRole('button', { name: enMessages.addRate }),
      ).toBeDisabled();
      unmount();

      const onlineSession = makeSession({ online: true });
      renderSheet(onlineSession);

      const addRateBtn = screen.getByRole('button', {
        name: enMessages.addRate,
      });
      expect(addRateBtn).toBeEnabled();
      fireEvent.click(addRateBtn);

      expect(screen.getByTestId('mock-add-rate-dialog')).toBeInTheDocument();
      fireEvent.click(
        screen.getByRole('button', { name: 'Trigger rate added' }),
      );
      expect(onlineSession.refresh).toHaveBeenCalledTimes(1);
    });

    it('toggles grid columns from the Columns tab using the same hidden-columns state', () => {
      renderSheet(makeSession());

      expect(gridState.latestProps?.columns.some((c) => c.id === 'sale')).toBe(
        true,
      );

      fireEvent.click(
        screen.getByRole('tab', { name: enMessages.priceSheetColumns }),
      );

      const saleCheckbox = screen.getByLabelText(enMessages.salePrice);
      expect(saleCheckbox).toBeChecked();
      fireEvent.click(saleCheckbox);

      expect(saleCheckbox).not.toBeChecked();
      expect(gridState.latestProps?.columns.some((c) => c.id === 'sale')).toBe(
        false,
      );
    });
  });
});
