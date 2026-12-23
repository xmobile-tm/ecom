// @vitest-environment jsdom

import ChatWidget from '@/pages/components/chat/ChatWidget';
import { usePlatform } from '@/pages/lib/PlatformContext';
import { useUserContext } from '@/pages/lib/UserContext';
import { screen } from '@testing-library/react';
import { createElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from './helpers/renderWithProviders';

const routerState = vi.hoisted(() => ({ pathname: '/' }));

vi.mock('next/router', () => ({
  useRouter: () => ({ pathname: routerState.pathname, push: vi.fn() }),
}));
vi.mock('@/pages/lib/UserContext', () => ({ useUserContext: vi.fn() }));
vi.mock('@/pages/lib/PlatformContext', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/pages/lib/PlatformContext')>()),
  usePlatform: vi.fn(),
}));

const renderAs = (grade: string | null, platform: 'web' | 'mobile' = 'web') => {
  vi.mocked(usePlatform).mockReturnValue(platform);
  vi.mocked(useUserContext).mockReturnValue({
    user: grade ? { id: 'u', grade } : undefined,
  } as never);
  return renderWithProviders(createElement(ChatWidget));
};

describe('ChatWidget', () => {
  beforeEach(() => {
    routerState.pathname = '/';
  });

  it('shows the bubble on web to customers on /', () => {
    renderAs('FREE', 'web');
    expect(screen.getByLabelText('chat')).toBeTruthy();
  });

  it('shows the bubble on web to guests on /', () => {
    renderAs(null, 'web');
    expect(screen.getByLabelText('chat')).toBeTruthy();
  });

  it.each([
    ['customers', 'FREE'],
    ['guests', null],
  ])('hides the bubble on /chat for %s', (_label, grade) => {
    routerState.pathname = '/chat';
    renderAs(grade, 'web');
    expect(screen.queryByLabelText('chat')).toBeNull();
  });

  it.each(['ADMIN', 'SUPERUSER'])('hides the bubble on web for %s', (grade) => {
    renderAs(grade, 'web');
    expect(screen.queryByLabelText('chat')).toBeNull();
  });

  it.each([
    ['customers', 'FREE'],
    ['guests', null],
    ['ADMIN', 'ADMIN'],
    ['SUPERUSER', 'SUPERUSER'],
  ])('hides the bubble on mobile for %s', (_label, grade) => {
    renderAs(grade, 'mobile');
    expect(screen.queryByLabelText('chat')).toBeNull();
  });
});
