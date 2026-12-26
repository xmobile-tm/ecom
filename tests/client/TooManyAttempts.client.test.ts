// @vitest-environment jsdom

import SigninPage from '@/pages/user/signin.page';
import SignupPage from '@/pages/user/signup.page';
import ch from '@/i18n/ch.json';
import en from '@/i18n/en.json';
import ru from '@/i18n/ru.json';
import tk from '@/i18n/tk.json';
import tr from '@/i18n/tr.json';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import mockRouter from 'next-router-mock';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from './helpers/renderWithProviders';

vi.mock('@/pages/lib/UserContext', () => ({
  useUserContext: () => ({
    user: undefined as unknown,
    isLoading: false,
    setUser: vi.fn(),
    setAccessToken: vi.fn(),
  }),
}));

/**
 * Over the sign-in limit, nginx answers instead of Next (infra repo,
 * ecom/nginx/sites-available/default). This is that answer.
 */
const NGINX_ANSWER = '{"success":false,"message":"tooManyAttempts"}';

const fetchMock = vi.fn();

beforeEach(() => {
  mockRouter.setCurrentUrl('/user/signin');
  fetchMock.mockImplementation(
    async () =>
      new Response(NGINX_ANSWER, {
        status: 429,
        headers: { 'Content-Type': 'application/json', 'Retry-After': '60' },
      }),
  );
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

function fill(form: HTMLFormElement, values: Record<string, string>) {
  Object.entries(values).forEach(([name, value]) => {
    const input = form.querySelector<HTMLInputElement>(`[name="${name}"]`);
    if (input == null) throw new Error(`No "${name}" field`);
    fireEvent.change(input, { target: { value } });
  });
}

const account = { email: 'guest@example.com', password: 'secret-1' };

describe('too many attempts', () => {
  it.each([
    ['sign-in', SigninPage, '/api/user/signin', account],
    [
      'sign-up',
      SignupPage,
      '/api/user/signup',
      {
        ...account,
        name: 'Guest',
        passwordConfirm: account.password,
        phoneNumber: '61004933',
      },
    ],
  ])('the %s form says to wait', async (_, Page, path, values) => {
    const { container } = renderWithProviders(createElement(Page), {
      locale: 'ru',
      messages: ru,
    });
    const form = container.querySelector('form') as HTMLFormElement;
    fill(form, values);
    fireEvent.submit(form);

    await waitFor(() =>
      expect(screen.getByText(ru.tooManyAttempts)).toBeTruthy(),
    );
    expect(fetchMock.mock.calls.filter(([url]) => url === path)).toHaveLength(
      1,
    );
    expect(mockRouter.asPath).toBe('/user/signin');
  });

  it('has its own text in every language', () => {
    const texts = [ru, en, tk, tr, ch].map((m) => m.tooManyAttempts);
    expect(texts.every(Boolean)).toBe(true);
    expect(new Set(texts).size).toBe(5);
  });
});
