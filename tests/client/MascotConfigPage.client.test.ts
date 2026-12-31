// @vitest-environment jsdom

import enMessages from '@/i18n/en.json';
import MascotConfigPage, {
  getServerSideProps,
} from '@/pages/admin/mascot.page';
import { useFetchWithCreds } from '@/pages/lib/fetch';
import {
  SETTING_ROWS,
  STARTING_SETTINGS,
  type SettingKey,
} from '@/pages/lib/mascot/settings';
import { useUserContext } from '@/pages/lib/UserContext';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { createElement, ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from './helpers/renderWithProviders';

const { findSaved, guard, router } = vi.hoisted(() => ({
  findSaved: vi.fn(),
  guard: vi.fn(),
  // One object, as in the app.
  router: { asPath: '/admin/mascot', replace: vi.fn() },
}));

vi.mock('next/router', () => ({ useRouter: () => router }));

vi.mock('@/pages/lib/UserContext', () => ({ useUserContext: vi.fn() }));
vi.mock('@/pages/lib/fetch', () => ({ useFetchWithCreds: vi.fn() }));
vi.mock('@/pages/components/admin/AdminLayout', () => ({
  TOPBAR_HEIGHT: 64,
  default: ({ children }: { children: ReactNode }) => children,
}));
vi.mock('@/pages/components/admin/adminServerSideProps', () => ({
  adminServerSideProps: (superuserOnly: boolean) => () => guard(superuserOnly),
}));
vi.mock('@/lib/dbClient', () => ({
  default: { mascotConfig: { findUnique: findSaved } },
}));

const texts = enMessages as Record<string, string>;
const fetchWithCreds = vi.fn();

const setGrade = (grade: string) =>
  vi.mocked(useUserContext).mockReturnValue({
    user: { id: 'u1', grade },
    accessToken: 'token',
    isLoading: false,
  } as never);

beforeEach(() => {
  setGrade('SUPERUSER');
  fetchWithCreds.mockReset().mockResolvedValue({ success: true });
  vi.mocked(useFetchWithCreds).mockReturnValue(fetchWithCreds as never);
  findSaved.mockReset();
  router.replace.mockReset();
  guard.mockReset().mockResolvedValue({ props: { messages: {} } });
});

const open = (
  settings: Partial<Record<SettingKey, number>> = {},
  master: 'off' | 'staff' | 'on' = 'staff',
) =>
  renderWithProviders(
    createElement(MascotConfigPage, {
      initialConfig: {
        master,
        settings: { ...STARTING_SETTINGS, ...settings },
      },
    }),
    { locale: 'en' },
  );

// By label, as searching this long page by role takes seconds.
const field = (key: SettingKey) =>
  screen.getByLabelText<HTMLInputElement>(texts[`mascotValue_${key}`]);
const type = (key: SettingKey, value: string) =>
  fireEvent.change(field(key), { target: { value } });
const press = (name: string) =>
  fireEvent.click(screen.getByRole('button', { name }));

describe('Max settings page', () => {
  it('shows every value with its unit, explanation and range', () => {
    const { container } = open({ heightPhone: 95 }, 'on');
    // Read once: searching this long page for every text takes seconds.
    const shown = container.textContent;

    expect(container.querySelectorAll('input[type="text"]')).toHaveLength(
      SETTING_ROWS.length,
    );
    SETTING_ROWS.forEach(({ key, unit, min, max, start }) => {
      const input = field(key);
      expect(input).toHaveValue(String(key === 'heightPhone' ? 95 : start));
      expect(input).toHaveAccessibleDescription(`Allowed: ${min} to ${max}`);
      expect(shown).toContain(texts[`mascotHelp_${key}`]);
      expect(shown).toContain(texts[`mascotUnit_${unit}`]);
    });
    expect(screen.getByRole('radio', { name: 'Everyone' })).toBeChecked();
  });

  it('saves the switch and all values as numbers', async () => {
    open();
    fireEvent.click(screen.getByRole('radio', { name: 'Nobody' }));
    type('heightPhone', '100');
    type('hop', '0,4');
    press('Save');

    expect(await screen.findByText(texts.mascotSaveSuccess)).toBeVisible();
    expect(fetchWithCreds).toHaveBeenCalledExactlyOnceWith({
      accessToken: 'token',
      path: '/api/mascot-config',
      method: 'PUT',
      body: {
        master: 'off',
        settings: { ...STARTING_SETTINGS, heightPhone: 100, hop: 0.4 },
      },
    });
  });

  it.each(['49', '141', '', ' ', 'abc', '-80'])(
    'refuses "%s" as his height, at the field',
    (value) => {
      open();
      type('heightPhone', value);
      press('Save');

      expect(fetchWithCreds).not.toHaveBeenCalled();
      expect(field('heightPhone')).toHaveAccessibleDescription(
        '“Height on phones” must be a number from 50 to 140.',
      );
      expect(field('heightPhone')).toBeInvalid();
      expect(field('heightPhone')).toHaveFocus();
      expect(field('heightDesktop')).toBeValid();

      type('heightPhone', '50');
      expect(field('heightPhone')).toBeValid();
    },
  );

  it('refuses a shortest rest above the longest, at both fields', () => {
    open();
    type('restMin', '10');
    press('Save');

    expect(fetchWithCreds).not.toHaveBeenCalled();
    ['restMin', 'restMax'].forEach((key) =>
      expect(field(key as SettingKey)).toHaveAccessibleDescription(
        "“Shortest rest” can't be higher than “Longest rest”.",
      ),
    );
  });

  it('shows a bad pair and an empty field together', () => {
    open();
    type('restMin', '10');
    type('gravity', '');
    press('Save');

    expect(field('gravity')).toBeInvalid();
    expect(field('restMin')).toBeInvalid();
  });

  it('fills in the starting values, keeps the switch and saves only on Save', async () => {
    open({ heightPhone: 95 }, 'on');
    type('gravity', '');
    press('Save');
    press('Back to starting values');

    expect(screen.getByText(texts.mascotResetDone)).toBeVisible();
    expect(field('heightPhone')).toHaveValue('80');
    expect(field('gravity')).toBeValid();
    expect(fetchWithCreds).not.toHaveBeenCalled();

    press('Save');
    await waitFor(() =>
      expect(fetchWithCreds).toHaveBeenCalledWith(
        expect.objectContaining({
          body: { master: 'on', settings: STARTING_SETTINGS },
        }),
      ),
    );
  });

  it.each([
    ['is refused', () => Promise.resolve({ success: false })],
    ['fails', () => Promise.reject(new Error('offline'))],
  ])('says so and keeps the typed values when saving %s', async (_, reply) => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    fetchWithCreds.mockImplementation(reply);
    open();
    type('heightPhone', '100');
    press('Save');

    expect(await screen.findByText(texts.mascotSaveError)).toBeVisible();
    expect(field('heightPhone')).toHaveValue('100');
    expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled();
  });

  it('shows no form when the settings could not be loaded', () => {
    renderWithProviders(
      createElement(MascotConfigPage, { initialConfig: null }),
      { locale: 'en' },
    );

    expect(screen.getByText(texts.mascotLoadError)).toBeVisible();
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
    press('Try again');
    expect(router.replace).toHaveBeenCalledWith('/admin/mascot');
  });

  it('lets an admin in', () => {
    setGrade('ADMIN');
    open();

    expect(field('heightPhone')).toBeVisible();
    expect(router.replace).not.toHaveBeenCalled();
  });

  it('lets a Helper look, but change nothing', () => {
    setGrade('HELPER');
    open();

    expect(field('heightPhone')).toBeDisabled();
    expect(screen.getByLabelText(texts.mascotMaster_on)).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
    expect(screen.queryByText(texts.mascotReset)).toBeNull();
    expect(router.replace).not.toHaveBeenCalled();
  });

  it('sends a customer away', () => {
    setGrade('FREE');
    open();

    expect(screen.queryByRole('textbox')).toBeNull();
    expect(router.replace).toHaveBeenCalledWith('/');
  });
});

describe('Max settings page on the server', () => {
  const load = () => getServerSideProps({} as never);

  it('gives the saved settings, completed', async () => {
    findSaved.mockResolvedValue({
      master: 'on',
      settings: { heightPhone: 95 },
    });
    expect(await load()).toMatchObject({
      props: {
        initialConfig: {
          master: 'on',
          settings: { ...STARTING_SETTINGS, heightPhone: 95 },
        },
      },
    });
    // Not superuser-only.
    expect(guard).toHaveBeenCalledWith(undefined);
  });

  it('gives the starting ones when nothing is saved yet', async () => {
    findSaved.mockResolvedValue(null);
    expect(await load()).toMatchObject({
      props: {
        initialConfig: { master: 'staff', settings: STARTING_SETTINGS },
      },
    });
  });

  it('gives none when the database fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    findSaved.mockRejectedValue(new Error('down'));
    expect(await load()).toMatchObject({ props: { initialConfig: null } });
  });

  it('reads nothing for someone the guard turns away', async () => {
    const away = { redirect: { destination: '/ru/', permanent: false } };
    guard.mockResolvedValue(away);
    expect(await load()).toEqual(away);
    expect(findSaved).not.toHaveBeenCalled();
  });
});
