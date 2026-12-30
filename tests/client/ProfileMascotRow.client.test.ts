// @vitest-environment jsdom

import { STARTING_SETTINGS } from '@/pages/lib/mascot/settings';
import { act, fireEvent, screen } from '@testing-library/react';
import { createElement, ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from './helpers/renderWithProviders';

const { account, device } = vi.hoisted(() => ({
  account: { grade: undefined as string | undefined },
  device: { platform: 'mobile' },
}));

vi.mock('@/pages/lib/UserContext', () => ({
  useUserContext: () => ({
    user: account.grade
      ? { id: 'u1', name: 'Test', grade: account.grade }
      : undefined,
    isLoading: false,
  }),
}));
vi.mock('@/pages/lib/PlatformContext', () => ({
  default: ({ children }: { children: ReactNode }) => children,
  usePlatform: () => device.platform,
}));
vi.mock('@/pages/lib/StalePricesContext', () => ({
  useStalePrices: () => ({ staleCount: 0 }),
}));
vi.mock('@/pages/components/Layout', () => ({
  default: ({ children }: { children: ReactNode }) => children,
}));
vi.mock('@/pages/user/components/AccountNav', () => ({
  default: (): null => null,
}));
vi.mock('@/pages/lib/signOut', () => ({ clearSessionOnDevice: vi.fn() }));
vi.mock('@/pages/lib/fcm/fcmClient', () => ({
  FCM_REGISTRATION_EVENT: 'fcm',
  isNotificationsSupported: () => false,
  isNotificationsActive: async () => false,
}));

const request = vi.fn<typeof fetch>();
const answer = (master: string, status = 200) =>
  request.mockImplementation(async () =>
    Response.json(
      {
        success: status === 200,
        message: '',
        data: { master, settings: STARTING_SETTINGS },
      },
      { status },
    ),
  );

const setMemory = (gigabytes: number | undefined) =>
  Object.defineProperty(navigator, 'deviceMemory', {
    value: gigabytes,
    configurable: true,
  });

const setReducedMotion = (reduce: boolean) =>
  vi.spyOn(window, 'matchMedia').mockImplementation(
    (media: string) =>
      ({
        matches: reduce && media.includes('reduce'),
        media,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      }) as unknown as MediaQueryList,
  );

const row = () =>
  screen.queryByRole<HTMLInputElement>('checkbox', {
    name: 'Max on the pages',
  });

/** Opens the page as after a page load: the settings are requested once. */
const open = async () => {
  vi.resetModules();
  const { default: Profile } = await import('@/pages/user/index.page');
  const page = renderWithProviders(createElement(Profile), { locale: 'en' });
  await act(async () => {
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
  });
  // The page itself is there, whatever happens to the row.
  expect(screen.getByText('App Language')).toBeInTheDocument();
  return page;
};

describe('Max on the profile page', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', request);
    request.mockReset();
    answer('on');
    setReducedMotion(false);
    setMemory(8);
    account.grade = 'FREE';
    device.platform = 'mobile';
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    setMemory(undefined);
    localStorage.clear();
  });

  it('hides him and brings him back at once', async () => {
    await open();
    const { isMascotHidden } = await import('@/pages/lib/mascot/choice');
    expect(row()).toBeChecked();

    fireEvent.click(row());
    expect(row()).not.toBeChecked();
    expect(isMascotHidden()).toBe(true);

    fireEvent.click(row());
    expect(row()).toBeChecked();
    expect(isMascotHidden()).toBe(false);
  });

  it('is remembered on the device', async () => {
    const { unmount } = await open();
    fireEvent.click(row());
    unmount();

    await open();
    expect(row()).not.toBeChecked();
  });

  it.each([
    ['mobile', undefined],
    ['web', undefined],
    ['web', 'FREE'],
  ])('is also there on %s for %s', async (platform, grade) => {
    device.platform = platform;
    account.grade = grade;
    await open();
    expect(row()).toBeChecked();
  });

  it('is there when the browser does not tell its memory', async () => {
    setMemory(undefined);
    await open();
    expect(row()).toBeInTheDocument();
  });

  it('is there for staff while only staff see him', async () => {
    answer('staff');
    account.grade = 'ADMIN';
    await open();
    expect(row()).toBeInTheDocument();
  });

  it.each<[string, () => void]>([
    ['nobody sees him', () => answer('off')],
    ['only staff see him', () => answer('staff')],
    ['it is a cheap phone', () => setMemory(2)],
    ['the settings fail to load', () => answer('on', 500)],
    ['there is no network', () => request.mockRejectedValue(new Error('off'))],
  ])('is not there when %s', async (_, arrange) => {
    arrange();
    await open();
    expect(request).toHaveBeenCalledOnce();
    expect(row()).toBeNull();
  });

  describe('on a later visit, before the settings are here', () => {
    /** The settings of the next page load come only when this is called. */
    const holdAnswer = () => {
      let release: () => void;
      const held = new Promise<void>((resolve) => {
        release = resolve;
      });
      const respond = request.getMockImplementation();
      request.mockImplementation(async (...args) => {
        await held;
        return respond(...args);
      });
      return () =>
        act(async () => {
          release();
          await new Promise((resolve) => {
            setTimeout(resolve, 0);
          });
        });
    };

    it('is there from the start when it was there last time', async () => {
      const { unmount } = await open();
      unmount();

      const release = holdAnswer();
      await open();
      expect(row()).toBeChecked();
      await release();
      expect(row()).toBeChecked();
    });

    it('goes away, also for the next visit, when the owner turned him off', async () => {
      const { unmount } = await open();
      unmount();

      answer('off');
      const release = holdAnswer();
      const second = await open();
      expect(row()).toBeInTheDocument();
      await release();
      expect(row()).toBeNull();
      second.unmount();

      holdAnswer();
      await open();
      expect(row()).toBeNull();
    });

    it('is not there with reduced motion', async () => {
      const { unmount } = await open();
      unmount();

      setReducedMotion(true);
      await open();
      expect(row()).toBeNull();
    });
  });

  it('is not there, and asks nothing, with reduced motion', async () => {
    setReducedMotion(true);
    await open();
    expect(row()).toBeNull();
    expect(request).not.toHaveBeenCalled();
  });
});
