// @vitest-environment jsdom

import ru from '@/i18n/ru.json';
import ServerLogsPage from '@/pages/admin/server-logs.page';
import handler from '@/pages/api/server-logs/[filename].page';
import { useFetchWithCreds } from '@/pages/lib/fetch';
import { useUserContext } from '@/pages/lib/UserContext';
import { screen } from '@testing-library/react';
import { createElement, ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from './helpers/renderWithProviders';

vi.mock('@/pages/lib/UserContext', () => ({ useUserContext: vi.fn() }));
vi.mock('@/pages/lib/fetch', () => ({ useFetchWithCreds: vi.fn() }));
vi.mock('next/router', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@/pages/components/admin/AdminLayout', () => ({
  default: ({ children }: { children: ReactNode }) => children,
}));
vi.mock('@/pages/components/admin/adminServerSideProps', () => ({
  adminServerSideProps: vi.fn(),
}));
vi.mock('@/pages/api/utils/tokenUtils', () => ({ ACCESS_SECRET: 'secret' }));
vi.mock('@/pages/api/utils/authMiddleware', () => ({
  default: (next: unknown) => next,
  currentGrade: async () => 'SUPERUSER',
}));

const user = { id: 'u1', grade: 'SUPERUSER' };
const fetchWithCreds = vi.fn();

beforeEach(() => {
  vi.mocked(useUserContext).mockReturnValue({
    user,
    accessToken: 'token',
    isLoading: false,
  } as never);
  fetchWithCreds.mockReset();
  vi.mocked(useFetchWithCreds).mockReturnValue(fetchWithCreds as never);
});

const render = (files: string[], file?: object) => {
  fetchWithCreds.mockImplementation(async ({ path }: { path: string }) =>
    path === '/api/server-logs' ? { success: true, data: files } : file,
  );
  renderWithProviders(createElement(ServerLogsPage), {
    locale: 'ru',
    messages: ru,
  });
};

describe('server logs page', () => {
  it('is translated when there are no log files', async () => {
    render([]);

    expect(await screen.findByText('Выберите файл лога')).toBeTruthy();
  });

  it('translates the empty content text', async () => {
    render(['app.log'], { success: true, data: { content: '' } });

    expect(await screen.findByText('Нет содержимого')).toBeTruthy();
  });

  it.each([
    ['Log file not found', 'Файл лога не найден.'],
    [
      'Log file is too large (2.50MB). Maximum allowed size is 1MB.',
      'Файл лога слишком большой (2.50 МБ). Максимальный размер — 1 МБ.',
    ],
    ['Failed to read log file', 'Не удалось загрузить файл лога.'],
  ])('translates the API error "%s"', async (message, shown) => {
    render(['app.log'], { success: false, message });

    // Once in the page, once in the snackbar.
    expect(await screen.findAllByText(shown)).toHaveLength(2);
  });
});

describe('GET /api/server-logs/[filename]', () => {
  it('answers 404 for a missing log file', async () => {
    const res = {
      setHeader: vi.fn(),
      status: vi.fn().mockReturnThis(),
      json: vi.fn(),
    };

    await handler(
      {
        method: 'GET',
        userId: 'u1',
        query: { filename: 'no-such-file.log' },
      } as never,
      res as never,
    );

    expect(res.status).toHaveBeenCalledWith(404);
    expect(res.json).toHaveBeenCalledWith({
      success: false,
      message: 'Log file not found',
    });
  });
});
