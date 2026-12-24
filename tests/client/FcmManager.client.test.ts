// @vitest-environment jsdom
import FcmManager from '@/pages/components/FcmManager';
import { render, waitFor } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const refreshUnreadCount = vi.fn();
const loadNotifications = vi.fn();
const onMessageMock = vi.fn();
const initializeOrGetMessagingMock = vi.fn();
const getFCMTokenMock = vi.fn();
const registerFCMTokenMock = vi.fn();
const saveRegistrationMock = vi.fn();
const hasNotificationPermissionMock = vi.fn();
const isNotificationsOptedOutMock = vi.fn();
const getNativeNotificationPermissionStatusMock = vi.fn();
const isWebViewMock = vi.fn();

vi.mock('@/pages/lib/UserContext', () => ({
  useUserContext: () => ({
    user: { id: 'user-1' },
    accessToken: 'access-token-1',
  }),
}));

vi.mock('@/pages/lib/NotificationContext', () => ({
  useNotificationContext: () => ({
    refreshUnreadCount,
    loadNotifications,
  }),
}));

vi.mock('@/pages/lib/fcm/fcmClient', () => ({
  FCM_REGISTRATION_EVENT: 'fcm-registration-change',
  FCM_TOKEN_STORAGE_KEY: 'fcm_token',
  getDeviceInfo: () => ({ platform: 'web' }),
  getFCMToken: (...args: unknown[]) => getFCMTokenMock(...args),
  getNativeNotificationPermissionStatus: (...args: unknown[]) =>
    getNativeNotificationPermissionStatusMock(...args),
  hasNotificationPermission: (...args: unknown[]) =>
    hasNotificationPermissionMock(...args),
  initializeOrGetMessaging: (...args: unknown[]) =>
    initializeOrGetMessagingMock(...args),
  isNotificationsOptedOut: (...args: unknown[]) =>
    isNotificationsOptedOutMock(...args),
  registerFCMToken: (...args: unknown[]) => registerFCMTokenMock(...args),
  saveRegistration: (...args: unknown[]) => saveRegistrationMock(...args),
}));

vi.mock('@/pages/lib/serviceWorker', () => ({
  isWebView: (...args: unknown[]) => isWebViewMock(...args),
}));

vi.mock('firebase/messaging', () => ({
  onMessage: (...args: unknown[]) => onMessageMock(...args),
}));

describe('FcmManager', () => {
  const swListeners = new Map<string, Array<(event: MessageEvent) => void>>();

  beforeEach(() => {
    vi.clearAllMocks();
    swListeners.clear();
    localStorage.clear();

    refreshUnreadCount.mockResolvedValue(undefined);
    loadNotifications.mockResolvedValue(undefined);
    initializeOrGetMessagingMock.mockResolvedValue({ id: 'messaging' });
    getFCMTokenMock.mockResolvedValue('fcm-token-1');
    registerFCMTokenMock.mockResolvedValue(true);
    hasNotificationPermissionMock.mockReturnValue(true);
    isNotificationsOptedOutMock.mockReturnValue(false);
    isWebViewMock.mockReturnValue(false);
    onMessageMock.mockReturnValue(vi.fn());

    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: {
        controller: {},
        addEventListener: vi.fn(
          (type: string, handler: (event: MessageEvent) => void) => {
            const existing = swListeners.get(type) ?? [];
            existing.push(handler);
            swListeners.set(type, existing);
          },
        ),
        removeEventListener: vi.fn(),
      },
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('refreshes unread count and reloads notifications on foreground onMessage', async () => {
    render(createElement(FcmManager));

    await waitFor(() => {
      expect(onMessageMock).toHaveBeenCalledTimes(1);
    });

    const onMessageCallback = onMessageMock.mock.calls[0][1];
    onMessageCallback({
      data: { type: 'CHAT_ANSWERED', sessionId: 's1' },
    });

    expect(refreshUnreadCount).toHaveBeenCalledTimes(1);
    expect(loadNotifications).toHaveBeenCalledTimes(1);
    expect(loadNotifications).toHaveBeenCalledWith(null);
  });

  it('refreshes unread count and reloads notifications on SW FCM_FOREGROUND_MESSAGE', async () => {
    render(createElement(FcmManager));

    await waitFor(() => {
      expect(swListeners.get('message')).toHaveLength(1);
    });

    const swMessageHandler = swListeners.get('message')![0];
    swMessageHandler({
      data: {
        type: 'FCM_FOREGROUND_MESSAGE',
        payload: { data: { type: 'CHAT_MESSAGE', sessionId: 's2' } },
      },
    } as MessageEvent);

    expect(refreshUnreadCount).toHaveBeenCalledTimes(1);
    expect(loadNotifications).toHaveBeenCalledTimes(1);
    expect(loadNotifications).toHaveBeenCalledWith(null);
  });
});
