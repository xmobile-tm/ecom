// @vitest-environment jsdom

import type { SecondHandAdminItem } from '@/lib/secondHand/types';
import SecondHandAdminPage from '@/pages/admin/second-hand.page';
import ListingForm from '@/pages/components/secondHand/admin/ListingForm';
import { shrinkPhoto } from '@/pages/components/secondHand/admin/shrinkPhoto';
import { fetchBrands } from '@/pages/lib/apis';
import type { BrandProps } from '@/pages/lib/types';
import { useUserContext } from '@/pages/lib/UserContext';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from './helpers/renderWithProviders';

vi.mock('@/pages/lib/UserContext', () => ({ useUserContext: vi.fn() }));
vi.mock('@/pages/lib/apis', () => ({
  fetchBrands: vi.fn().mockResolvedValue([]),
}));
vi.mock('@/pages/components/admin/AdminLayout', () => ({
  default: ({ children }: { children: unknown }) => children,
}));
vi.mock('next/router', () => ({
  useRouter: () => ({
    pathname: '/admin/second-hand',
    push: vi.fn(),
    replace: vi.fn(),
  }),
}));

const SAMPLE_BRANDS: BrandProps[] = [
  {
    id: 'b-apple',
    name: 'Apple',
    productCount: 5,
    createdAt: '2026-01-01T00:00:00.000Z',
  },
];

const SAMPLE_LISTING: SecondHandAdminItem = {
  id: 'ad-1',
  slug: 'apple-iphone-13-abc123',
  device: 'PHONE',
  brandId: 'b-apple',
  brandName: 'Apple',
  model: 'iPhone 13',
  color: 'Black',
  priceTmt: 6500,
  imgUrl: 'old-photo.webp',
  imgUrls: ['old-photo.webp'],
  condition: 'EXCELLENT',
  repaired: 'never',
  waterDamage: 'none',
  defects: [],
  included: ['box'],
  note: 'Clean phone',
  details: {
    storageGb: 128,
    batteryHealth: 90,
    screen: 'original',
    battery: 'original',
    biometrics: 'works',
    cameras: 'works',
  },
  storageGb: 128,
  batteryHealth: 90,
  warrantyDays: 30,
  accountRemoved: true,
  imei: '123456789012345',
  seller: 'XMOBILE',
  sellerName: null,
  sellerPhone: null,
  sellerCity: null,
  sellerAgreed: false,
  ownerName: 'Admin',
  status: 'ACTIVE',
  expiresAt: null,
  isExpired: false,
  createdAt: '2026-04-01T10:00:00.000Z',
  isSold: false,
};

const fetchMock = vi.fn();
const setAccessTokenMock = vi.fn();
const createImageBitmapMock = vi.fn();

function jsonResponse(
  body: unknown,
  options?: { status?: number; authHeader?: string },
) {
  const headers = new Headers({ 'Content-Type': 'application/json' });
  if (options?.authHeader) {
    headers.set('Authorization', options.authHeader);
  }
  return new Response(JSON.stringify(body), {
    status: options?.status ?? 200,
    headers,
  });
}

function getDialog(): HTMLElement {
  const dialog = document.querySelector('[role="dialog"]');
  if (!dialog) throw new Error('Dialog not found');
  return dialog as HTMLElement;
}

function setField(container: HTMLElement, label: RegExp, value: string) {
  fireEvent.change(within(container).getByLabelText(label), {
    target: { value },
  });
}

function setSelectById(dialog: HTMLElement, selectId: string, value: string) {
  const trigger = dialog.querySelector(`#${selectId}`);
  const nativeInput = trigger?.nextElementSibling as HTMLInputElement | null;
  if (!nativeInput) throw new Error(`Select input for #${selectId} not found`);
  fireEvent.change(nativeInput, { target: { value } });
}

describe('admin second-hand page', () => {
  beforeEach(() => {
    fetchMock.mockReset();
    setAccessTokenMock.mockReset();
    createImageBitmapMock.mockReset();
    createImageBitmapMock.mockRejectedValue(new Error('not supported in test'));

    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal('createImageBitmap', createImageBitmapMock);
    vi.stubGlobal(
      'URL',
      Object.assign(URL, {
        createObjectURL: vi.fn(() => 'blob:mock-preview'),
        revokeObjectURL: vi.fn(),
      }),
    );

    vi.mocked(useUserContext).mockReturnValue({
      user: { id: 'admin-1', grade: 'ADMIN' },
      accessToken: 'token-1',
      setAccessToken: setAccessTokenMock,
      isLoading: false,
    } as never);

    vi.mocked(fetchBrands).mockResolvedValue(SAMPLE_BRANDS);

    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/admin/second-hand?')) {
        return jsonResponse({
          success: true,
          data: { items: [SAMPLE_LISTING], total: 1, pageCount: 1 },
        });
      }
      return jsonResponse({ success: true, data: SAMPLE_LISTING });
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('starts a new ad with no seller selected and blocks saving without one', async () => {
    renderWithProviders(
      createElement(ListingForm, {
        brands: SAMPLE_BRANDS,
        onClose: vi.fn(),
        onSaved: vi.fn(),
      }),
    );

    const dialog = getDialog();
    const xmobileRadio = within(dialog).getByLabelText(
      'Sold by xmobile',
    ) as HTMLInputElement;
    const privateRadio = within(dialog).getByLabelText(
      'Private seller',
    ) as HTMLInputElement;

    expect(xmobileRadio.checked).toBe(false);
    expect(privateRadio.checked).toBe(false);
    expect(
      within(dialog).queryByLabelText(/xmobile warranty, days/),
    ).toBeNull();
    expect(within(dialog).queryByLabelText(/Seller's name/)).toBeNull();
    expect(within(dialog).queryByLabelText(/Seller's phone/)).toBeNull();

    // Switch to WATCH so only one required select (screen) needs to be filled.
    fireEvent.click(within(dialog).getByLabelText('Smartwatches'));
    setField(dialog, /Model/, 'Watch Series 9');
    setField(dialog, /Price \(TMT\)/, '4200');
    fireEvent.click(within(dialog).getByLabelText(/Good/));
    setSelectById(dialog, 'detail-select-WATCH-screen', 'original');
    fireEvent.click(within(dialog).getByLabelText('Never repaired'));
    fireEvent.click(within(dialog).getByLabelText('No'));
    fireEvent.click(within(dialog).getByLabelText(/The old owner's account/));

    const fileInput = dialog.querySelector(
      'input[type="file"]',
    ) as HTMLInputElement;
    fireEvent.change(fileInput, {
      target: {
        files: [new File(['img'], 'watch.jpg', { type: 'image/jpeg' })],
      },
    });
    await within(dialog).findByText(/\(1\/8\)/);

    fireEvent.click(within(dialog).getByText('Save'));

    expect(
      within(dialog).getByText('Fill in all the required fields correctly'),
    ).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('swaps detail fields on device change, keeps typed values when switching back, and ignores hidden leftovers in unsaved-changes check', () => {
    const onClose = vi.fn();
    renderWithProviders(
      createElement(ListingForm, {
        listing: SAMPLE_LISTING,
        brands: SAMPLE_BRANDS,
        onClose,
        onSaved: vi.fn(),
      }),
    );

    const dialog = getDialog();
    expect(
      (within(dialog).getByLabelText(/Storage/) as HTMLInputElement).value,
    ).toBe('128');
    expect(
      (within(dialog).getByLabelText(/Battery health/) as HTMLInputElement)
        .value,
    ).toBe('90');
    expect(
      (within(dialog).getByLabelText(/IMEI/) as HTMLInputElement).value,
    ).toBe('123456789012345');
    expect(within(dialog).queryByLabelText(/Controllers/)).toBeNull();

    fireEvent.click(within(dialog).getByLabelText('Game consoles'));

    expect(within(dialog).getByLabelText(/Controllers/)).toBeTruthy();
    expect(within(dialog).getByLabelText(/Online account/)).toBeTruthy();
    expect(within(dialog).queryByLabelText(/RAM/)).toBeNull();
    expect(within(dialog).queryByLabelText(/IMEI/)).toBeNull();
    expect(
      (within(dialog).getByLabelText(/Storage/) as HTMLInputElement).value,
    ).toBe('128');

    setField(dialog, /Controllers/, '2');

    fireEvent.click(within(dialog).getByLabelText('Phones'));
    expect(
      (within(dialog).getByLabelText(/Battery health/) as HTMLInputElement)
        .value,
    ).toBe('90');
    expect(
      (within(dialog).getByLabelText(/IMEI/) as HTMLInputElement).value,
    ).toBe('123456789012345');

    fireEvent.click(within(dialog).getByText('Cancel'));
    expect(screen.queryByText('Unsaved changes')).toBeNull();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('shows seller fields and hides warranty when switching to PRIVATE', () => {
    renderWithProviders(
      createElement(ListingForm, {
        brands: SAMPLE_BRANDS,
        onClose: vi.fn(),
        onSaved: vi.fn(),
      }),
    );

    const dialog = getDialog();
    expect(
      within(dialog).queryByLabelText(/xmobile warranty, days/),
    ).toBeNull();
    expect(within(dialog).queryByLabelText(/Seller's name/)).toBeNull();

    fireEvent.click(within(dialog).getByLabelText('Sold by xmobile'));
    expect(
      within(dialog).getByLabelText(/xmobile warranty, days/),
    ).toBeTruthy();
    expect(within(dialog).queryByLabelText(/Seller's name/)).toBeNull();
    expect(within(dialog).queryByLabelText(/Seller's phone/)).toBeNull();

    fireEvent.click(within(dialog).getByLabelText('Private seller'));

    expect(
      within(dialog).queryByLabelText(/xmobile warranty, days/),
    ).toBeNull();
    expect(within(dialog).getByLabelText(/Seller's name/)).toBeTruthy();
    expect(within(dialog).getByLabelText(/Seller's phone/)).toBeTruthy();
    expect(within(dialog).getByLabelText(/City/)).toBeTruthy();
    expect(
      within(dialog).getByLabelText(
        /The seller agreed to show their phone number on the site/,
      ),
    ).toBeTruthy();
  });

  it('blocks saving when private seller agreement is missing and shows the message', () => {
    renderWithProviders(
      createElement(ListingForm, {
        listing: SAMPLE_LISTING,
        brands: SAMPLE_BRANDS,
        onClose: vi.fn(),
        onSaved: vi.fn(),
      }),
    );

    const dialog = getDialog();
    fireEvent.click(within(dialog).getByLabelText('Private seller'));
    setField(dialog, /Seller's name/, 'Aman');
    setField(dialog, /Seller's phone/, '+993 61 234567');
    setField(dialog, /City/, 'Ashgabat');

    fireEvent.click(within(dialog).getByText('Save'));

    expect(
      within(dialog).getByText(
        'Confirm that the seller agreed to show their number',
      ),
    ).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('sends right multipart data and photo order for one existing and one new photo', async () => {
    let capturedUrl = '';
    let capturedInit: RequestInit | undefined;

    fetchMock.mockImplementation(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.includes('/api/admin/second-hand?')) {
          return jsonResponse({
            success: true,
            data: { items: [SAMPLE_LISTING], total: 1, pageCount: 1 },
          });
        }
        if (
          url.endsWith('/api/admin/second-hand/ad-1') &&
          init?.method === 'PUT'
        ) {
          capturedUrl = url;
          capturedInit = init;
          return jsonResponse(
            { success: true, data: SAMPLE_LISTING },
            { authHeader: 'Bearer refreshed-token' },
          );
        }
        return jsonResponse({ success: true, data: SAMPLE_LISTING });
      },
    );

    renderWithProviders(createElement(SecondHandAdminPage));
    await screen.findByText('Apple iPhone 13');

    fireEvent.click(screen.getByText('Edit'));
    const dialog = getDialog();

    const fileInput = dialog.querySelector(
      'input[type="file"]',
    ) as HTMLInputElement;
    expect(fileInput.accept).toBe(
      'image/jpeg,image/png,image/webp,image/heic,image/heif',
    );

    const newPhoto = new File(['hello'], 'new-photo.jpg', {
      type: 'image/jpeg',
    });
    fireEvent.change(fileInput, { target: { files: [newPhoto] } });
    await within(dialog).findByText(/\(2\/8\)/);

    fireEvent.click(within(dialog).getByText('Save'));

    await waitFor(() => {
      expect(capturedUrl).toContain('/api/admin/second-hand/ad-1');
    });

    expect(capturedInit?.method).toBe('PUT');
    expect(capturedInit?.credentials).toBe('include');
    expect(
      (capturedInit?.headers as Record<string, string>)?.Authorization,
    ).toBe('Bearer token-1');

    const body = capturedInit?.body as FormData;
    expect(body).toBeInstanceOf(FormData);

    const parsedData = JSON.parse(String(body.get('data')));
    expect(parsedData.device).toBe('PHONE');
    expect(parsedData.brandId).toBe('b-apple');
    expect(parsedData.model).toBe('iPhone 13');
    expect(parsedData.priceTmt).toBe(6500);
    expect(parsedData.details.storageGb).toBe(128);
    expect(parsedData.accountRemoved).toBe(true);

    const parsedOrder = JSON.parse(String(body.get('order')));
    expect(parsedOrder).toEqual(['old-photo.webp', 'file:0']);

    const uploadedFiles = body.getAll('images');
    expect(uploadedFiles).toHaveLength(1);
    expect((uploadedFiles[0] as File).name).toBe('new-photo.jpg');

    expect(setAccessTokenMock).toHaveBeenCalledWith('refreshed-token');
  });

  it('calls the status route when marking an ad as sold', async () => {
    let patchUrl = '';
    let patchInit: RequestInit | undefined;

    fetchMock.mockImplementation(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.includes('/api/admin/second-hand?')) {
          return jsonResponse({
            success: true,
            data: { items: [SAMPLE_LISTING], total: 1, pageCount: 1 },
          });
        }
        if (url.includes('/status') && init?.method === 'PATCH') {
          patchUrl = url;
          patchInit = init;
          return jsonResponse({
            success: true,
            data: { ...SAMPLE_LISTING, status: 'SOLD', isSold: true },
          });
        }
        return jsonResponse({ success: true, data: SAMPLE_LISTING });
      },
    );

    renderWithProviders(createElement(SecondHandAdminPage));
    await screen.findByText('Apple iPhone 13');

    fireEvent.click(screen.getByText('Mark as sold'));

    await waitFor(() => {
      expect(patchUrl).toContain('/api/admin/second-hand/ad-1/status');
    });

    expect(patchInit?.method).toBe('PATCH');
    expect(patchInit?.credentials).toBe('include');
    expect((patchInit?.headers as Record<string, string>)?.Authorization).toBe(
      'Bearer token-1',
    );
    expect(JSON.parse(String(patchInit?.body))).toEqual({ action: 'sold' });
  });

  it('shrinkPhoto falls back to the original file when decoding fails', async () => {
    createImageBitmapMock.mockRejectedValueOnce(new Error('corrupt image'));
    const original = new File(['not-an-image'], 'broken.heic', {
      type: 'image/heic',
    });

    const result = await shrinkPhoto(original);

    expect(createImageBitmapMock).toHaveBeenCalledWith(original, {
      imageOrientation: 'from-image',
    });
    expect(result).toBe(original);
  });

  it('discards superseded list responses when switching status filters out of order', async () => {
    let resolveSold!: (res: Response) => void;
    let resolveActive!: (res: Response) => void;

    fetchMock.mockImplementation((input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('status=SOLD')) {
        return new Promise<Response>((resolve) => {
          resolveSold = resolve;
        });
      }
      if (url.includes('status=ACTIVE')) {
        return new Promise<Response>((resolve) => {
          resolveActive = resolve;
        });
      }
      return Promise.resolve(
        jsonResponse({
          success: true,
          data: { items: [SAMPLE_LISTING], total: 1, pageCount: 1 },
        }),
      );
    });

    renderWithProviders(createElement(SecondHandAdminPage));
    await screen.findByText('Apple iPhone 13');

    fireEvent.click(screen.getByText('Sold'));
    fireEvent.click(screen.getByText('Active'));

    resolveActive(
      jsonResponse({
        success: true,
        data: {
          items: [
            { ...SAMPLE_LISTING, id: 'ad-active', model: 'Active Pixel' },
          ],
          total: 1,
          pageCount: 1,
        },
      }),
    );
    await screen.findByText('Apple Active Pixel');

    resolveSold(
      jsonResponse({
        success: true,
        data: {
          items: [
            {
              ...SAMPLE_LISTING,
              id: 'ad-sold',
              model: 'Stale Sold Phone',
              status: 'SOLD',
              isSold: true,
            },
          ],
          total: 1,
          pageCount: 1,
        },
      }),
    );

    await waitFor(() => {
      expect(screen.getByText('Apple Active Pixel')).toBeTruthy();
    });
    expect(screen.queryByText('Apple Stale Sold Phone')).toBeNull();
  });

  it('discards stale list responses when paging and after a status change', async () => {
    let resolvePage2!: (res: Response) => void;
    let resolvePage3!: (res: Response) => void;
    let resolveReloadAfterPatch!: (res: Response) => void;
    let page3Count = 0;

    fetchMock.mockImplementation(
      (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.includes('/status') && init?.method === 'PATCH') {
          return Promise.resolve(
            jsonResponse({
              success: true,
              data: {
                ...SAMPLE_LISTING,
                id: 'ad-p3',
                model: 'Page 3 Phone',
                status: 'SOLD',
                isSold: true,
              },
            }),
          );
        }
        if (url.includes('page=2')) {
          return new Promise<Response>((resolve) => {
            resolvePage2 = resolve;
          });
        }
        if (url.includes('page=3')) {
          page3Count += 1;
          if (page3Count === 1) {
            return new Promise<Response>((resolve) => {
              resolvePage3 = resolve;
            });
          }
          return new Promise<Response>((resolve) => {
            resolveReloadAfterPatch = resolve;
          });
        }
        return Promise.resolve(
          jsonResponse({
            success: true,
            data: { items: [SAMPLE_LISTING], total: 60, pageCount: 3 },
          }),
        );
      },
    );

    renderWithProviders(createElement(SecondHandAdminPage));
    await screen.findByText('Apple iPhone 13');

    fireEvent.click(screen.getByLabelText('Go to page 2'));
    fireEvent.click(screen.getByLabelText('Go to page 3'));

    resolvePage3(
      jsonResponse({
        success: true,
        data: {
          items: [{ ...SAMPLE_LISTING, id: 'ad-p3', model: 'Page 3 Phone' }],
          total: 60,
          pageCount: 3,
        },
      }),
    );
    await screen.findByText('Apple Page 3 Phone');

    fireEvent.click(screen.getByText('Mark as sold'));
    await waitFor(() => {
      expect(resolveReloadAfterPatch).toBeTypeOf('function');
    });

    resolveReloadAfterPatch(
      jsonResponse({
        success: true,
        data: {
          items: [
            {
              ...SAMPLE_LISTING,
              id: 'ad-p3',
              model: 'Page 3 Sold',
              status: 'SOLD',
              isSold: true,
            },
          ],
          total: 60,
          pageCount: 3,
        },
      }),
    );
    await screen.findByText('Apple Page 3 Sold');

    resolvePage2(
      jsonResponse({
        success: true,
        data: {
          items: [{ ...SAMPLE_LISTING, id: 'ad-p2', model: 'Stale Page 2' }],
          total: 60,
          pageCount: 3,
        },
      }),
    );

    await waitFor(() => {
      expect(screen.getByText('Apple Page 3 Sold')).toBeTruthy();
    });
    expect(screen.queryByText('Apple Stale Page 2')).toBeNull();
  });
});
