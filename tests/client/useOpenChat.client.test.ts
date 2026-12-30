// @vitest-environment jsdom

import { useOpenChat } from '@/pages/lib/hooks/useOpenChat';
import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  user: { id: 'u', grade: 'ADMIN' } as
    | { id: string; grade: string }
    | undefined,
  platform: 'web',
  pathname: '/',
  push: vi.fn(),
  openChatPopup: vi.fn(),
}));

vi.mock('@/pages/lib/UserContext', () => ({
  useUserContext: () => ({ user: h.user }),
}));
vi.mock('@/pages/lib/ChatContext', () => ({
  useChatContext: () => ({ openChatPopup: h.openChatPopup }),
}));
vi.mock('@/pages/lib/PlatformContext', () => ({
  usePlatform: () => h.platform,
}));
vi.mock('next/router', () => ({
  useRouter: () => ({ pathname: h.pathname, push: h.push }),
}));

describe('useOpenChat', () => {
  beforeEach(() => {
    h.push.mockClear();
    h.openChatPopup.mockClear();
  });

  it.each([
    ['admin in the store', 'ADMIN', 'web', '/', null],
    ['customer in the store', 'FREE', 'web', '/', null],
    [
      'admin on an admin page',
      'ADMIN',
      'web',
      '/admin/orders',
      '/admin/chat?session=s1',
    ],
    ['admin on a phone', 'ADMIN', 'mobile', '/', '/admin/chat?session=s1'],
    ['customer on a phone', 'FREE', 'mobile', '/', '/chat?sessionId=s1'],
  ])('%s', (_name, grade, platform, pathname, page) => {
    Object.assign(h, { user: { id: 'u', grade }, platform, pathname });
    renderHook(() => useOpenChat()).result.current('s1');
    if (page) {
      expect(h.push).toHaveBeenCalledWith(page);
      expect(h.openChatPopup).not.toHaveBeenCalled();
    } else {
      expect(h.openChatPopup).toHaveBeenCalledWith('s1');
      expect(h.push).not.toHaveBeenCalled();
    }
  });
});
