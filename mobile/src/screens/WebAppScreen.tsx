import AsyncStorage from '@react-native-async-storage/async-storage';
import NetInfo from '@react-native-community/netinfo';
import CookieManager from '@react-native-cookies/cookies';
import messaging from '@react-native-firebase/messaging';
import { RefreshCw, WifiOff } from 'lucide-react-native';
import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  Animated,
  AppState,
  BackHandler,
  DevSettings,
  Linking,
  PermissionsAndroid,
  Platform,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import DeviceInfo from 'react-native-device-info';
import { WebView } from 'react-native-webview';
import { isSupportedLocale, resolveLocale } from '../i18n/locale';
import { getStrings } from '../i18n/strings';
import { takeAppStartScript } from '../lib/appStart';
import { FIRST_PAINT_JS, isFirstPaintOf } from '../lib/firstPaint';
import {
  createLoadRetryController,
  LoadRetryController,
} from '../lib/loadRetry';
import {
  createCrashLoopGuard,
  pageForLog,
  WEB_ERROR_HOOK_JS,
} from '../lib/crashReport';
import {
  breadcrumb,
  reportLoadFailure,
  reportRendererGone,
  reportWebError,
  setCrashKeys,
  setCrashUser,
} from '../lib/crashlytics';
import {
  classifyWebViewError,
  formatDiagnostics,
  RENDERER_GONE_CODE,
  RENDERER_GONE_ERROR,
  WebViewErrorDetail,
} from '../lib/webviewErrors';
import {
  filesResultScript,
  handleFilesRequest,
  NATIVE_FILES_FLAG_JS,
} from '../lib/nativeFiles';
import { NATIVE_BANNER_FLAG_JS } from '../lib/nativeBanner';
import {
  handleShareLinkRequest,
  NATIVE_SHARE_FLAG_JS,
} from '../lib/nativeShare';
import {
  cookieDomainFor,
  decideOrigin,
  DEV_ORIGINS,
  initialOrigin,
  isOutsideLink,
  pathOnOurSite,
  probeAll,
  probeOrigin,
  PRODUCTION_ORIGINS,
  redirectToActive,
} from '../lib/origins';
import {
  bridgeGuardJs,
  makeBridgeCode,
  openBridgeMessage,
} from '../lib/bridgeGuard';
import OnboardingScreen, { ONBOARDING_SEEN_KEY } from './OnboardingScreen';

const NAVY = '#20166E';
const INK = '#17161D';
const MUTED = '#8B8A98';
const FILL = '#F5F5F8';
const ICON_MUTED = '#B6B5C2';

// XMobile support line — matches SUPPORT_PHONES[0] in src/pages/support.page.tsx
const SUPPORT_PHONE = '+99361004933';

const NOTIF_DENIED_ONCE_KEY = 'NOTIF_PERMISSION_DENIED_ONCE';
const NOTIF_BLOCKED_KEY = 'NOTIF_PERMISSION_BLOCKED';
const INSTANT_ANSWER_MS = 400;

// Where the site is loaded from: xmobile.com.tm, or the relay for people on a
// VPN (lib/origins.ts). The last one that worked is opened at launch.
const ORIGINS: readonly string[] = __DEV__ ? DEV_ORIGINS : PRODUCTION_ORIGINS;

// iOS only: see lib/bridgeGuard. One per app run.
const BRIDGE_CODE = Platform.OS === 'ios' ? makeBridgeCode() : null;
const BRIDGE_GUARD_JS =
  BRIDGE_CODE === null ? '' : bridgeGuardJs(BRIDGE_CODE, ORIGINS);

/** Opens an outside page in the system browser (or its own app). */
function openOutside(url: string) {
  Linking.openURL(url).catch(error =>
    console.warn('[Links] could not open', pageForLog(url, false), error),
  );
}
const ACTIVE_ORIGIN_KEY = 'ACTIVE_ORIGIN';
// Links we send out (push notifications) name the production address.
const LINK_ORIGINS: readonly string[] = [...ORIGINS, ...PRODUCTION_ORIGINS];
// A network change (VPN on or off) comes as a burst of events, and the new
// route takes a moment to work: check once it has settled.
const NETWORK_SETTLE_MS = 1500;
const COOKIE_LIFETIME_YEARS = 10;

function cookieExpiry(): string {
  const expiresAt = new Date();
  expiresAt.setFullYear(expiresAt.getFullYear() + COOKIE_LIFETIME_YEARS);
  return expiresAt.toISOString();
}

type NotificationPermissionStatus = 'GRANTED' | 'NOT_DETERMINED' | 'BLOCKED';

/**
 * Cross-platform notification permission check.
 *
 * - Android 13+ (API 33+): uses PermissionsAndroid.
 * - iOS: uses the Firebase Messaging SDK which maps to
 *   UNUserNotificationCenter.getNotificationSettings().
 * - Older Android: always granted (no runtime permission needed).
 */
async function checkNotificationPermission(): Promise<NotificationPermissionStatus> {
  if (Platform.OS === 'android') {
    if (Number(Platform.Version) < 33) return 'GRANTED';
    const granted = await PermissionsAndroid.check(
      PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS,
    );
    if (granted) {
      await AsyncStorage.removeItem(NOTIF_BLOCKED_KEY);
      return 'GRANTED';
    }
    return (await AsyncStorage.getItem(NOTIF_BLOCKED_KEY))
      ? 'BLOCKED'
      : 'NOT_DETERMINED';
  }

  // iOS — AuthorizationStatus values:
  // AUTHORIZED = 1, PROVISIONAL = 3  → treat as granted
  // NOT_DETERMINED = 0, DENIED = -1  → treat as not granted
  const status = await messaging().hasPermission();
  if (
    status === messaging.AuthorizationStatus.AUTHORIZED ||
    status === messaging.AuthorizationStatus.PROVISIONAL
  ) {
    return 'GRANTED';
  }
  return status === messaging.AuthorizationStatus.DENIED
    ? 'BLOCKED'
    : 'NOT_DETERMINED';
}

/**
 * Cross-platform notification permission request.
 *
 * On iOS this triggers the native system alert (only shown once by the OS).
 * On Android 13+ it shows the runtime permission dialog.
 */
async function requestNotificationPermission(): Promise<
  'GRANTED' | 'DENIED' | 'BLOCKED'
> {
  if (Platform.OS === 'android') {
    if (Number(Platform.Version) < 33) return 'GRANTED';

    const startedAt = Date.now();
    const result = await PermissionsAndroid.request(
      PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS,
    );
    if (result === PermissionsAndroid.RESULTS.GRANTED) {
      await AsyncStorage.multiRemove([
        NOTIF_DENIED_ONCE_KEY,
        NOTIF_BLOCKED_KEY,
      ]);
      return 'GRANTED';
    }
    if (result === PermissionsAndroid.RESULTS.DENIED) {
      await AsyncStorage.setItem(NOTIF_DENIED_ONCE_KEY, '1');
      return 'DENIED';
    }
    const blocked =
      !!(await AsyncStorage.getItem(NOTIF_DENIED_ONCE_KEY)) ||
      Date.now() - startedAt < INSTANT_ANSWER_MS;
    if (!blocked) return 'DENIED';
    await AsyncStorage.setItem(NOTIF_BLOCKED_KEY, '1');
    return 'BLOCKED';
  }

  const current = await messaging().hasPermission();
  if (current === messaging.AuthorizationStatus.DENIED) return 'BLOCKED';

  // iOS — requestPermission shows the system alert the very first time.
  // Subsequent calls return the already-stored status without showing the alert.
  const status = await messaging().requestPermission({
    alert: true,
    badge: true,
    sound: true,
    provisional: false,
  });
  if (
    status === messaging.AuthorizationStatus.AUTHORIZED ||
    status === messaging.AuthorizationStatus.PROVISIONAL
  ) {
    return 'GRANTED';
  }
  // iOS never shows the alert again after a denial
  return status === messaging.AuthorizationStatus.DENIED ? 'BLOCKED' : 'DENIED';
}

/**
 * iOS requires explicit remote-message registration before getToken().
 * APNs must also succeed (Push capability + aps-environment in the signed app).
 */
async function ensureIOSRegisteredForRemoteMessages(): Promise<void> {
  if (Platform.OS !== 'ios') {
    return;
  }
  if (!messaging().isDeviceRegisteredForRemoteMessages) {
    await messaging().registerDeviceForRemoteMessages();
  }
}

function LoadingView() {
  const logoScale = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    const breathe = Animated.loop(
      Animated.sequence([
        Animated.timing(logoScale, {
          toValue: 1.06,
          duration: 1200,
          useNativeDriver: true,
        }),
        Animated.timing(logoScale, {
          toValue: 1,
          duration: 1200,
          useNativeDriver: true,
        }),
      ]),
    );
    breathe.start();
    return () => breathe.stop();
  }, [logoScale]);

  return (
    <View style={styles.loadingContainer}>
      <Animated.Image
        testID="loading-logo"
        source={require('../assets/images/xmobile-logo.png')}
        style={[styles.loadingLogo, { transform: [{ scale: logoScale }] }]}
        resizeMode="contain"
      />
    </View>
  );
}

function WebAppScreen() {
  const webViewRef = React.useRef<WebView>(null);
  const [storedToken, setStoredToken] = useState<string | null>(null);
  const [fcmToken, setFcmToken] = useState<string | null>(null);
  const [storedLocale, setStoredLocale] = useState<string | null>(null);
  const [storedGuestSession, setStoredGuestSession] = useState<string | null>(
    null,
  );
  const [isReady, setIsReady] = useState(false);
  const [hasSeenOnboarding, setHasSeenOnboarding] = useState(false);
  const [appStartJS, setAppStartJS] = useState('');

  // Language for the native screens (onboarding, offline, error). A stored
  // NEXT_LOCALE -- an explicit pick in the web app's language switcher -- always
  // wins; otherwise we read the OS language. Detection is re-run each launch
  // rather than written back to storage, so it stays a guess we can revise when
  // the user changes their phone's language, and never masquerades as a choice.
  const locale = useMemo(() => resolveLocale(storedLocale), [storedLocale]);
  const t = useMemo(() => getStrings(locale).app, [locale]);

  // Path the WebView opens on. Empty is the home page, which is both the
  // normal case and what the onboarding CTA ("continue as a guest") uses;
  // onboarding only sets a path when the user takes the sign-up link instead.
  const [initialPath, setInitialPath] = useState('');
  const [isOffline, setIsOffline] = useState(false);
  const [errorDetail, setErrorDetail] = useState<WebViewErrorDetail | null>(
    null,
  );
  const [httpErrorDetail, setHttpErrorDetail] =
    useState<WebViewErrorDetail | null>(null);
  const [isRetrying, setIsRetrying] = useState(false);
  const errorDetailRef = useRef<WebViewErrorDetail | null>(null);
  const httpErrorDetailRef = useRef<WebViewErrorDetail | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [paintedKey, setPaintedKey] = useState<string | null>(null);
  const canGoBackRef = useRef(false);
  const [canGoBack, setCanGoBack] = useState(false);
  const hasSeenOnboardingRef = useRef(false);
  const [pendingClickAction, setPendingClickAction] = useState<string | null>(
    null,
  );
  const [isWebAppReady, setIsWebAppReady] = useState(false);
  const isWebAppReadyRef = useRef(false);
  const webBannerReadyRef = useRef(false);
  const fcmTokenFetchedRef = useRef(false);

  // Notification queue: multiple foreground notifications are queued and shown one at a time
  type FcmNotification = {
    title: string;
    body: string;
    data?: { [key: string]: any };
  };
  const [notificationQueue, setNotificationQueue] = useState<FcmNotification[]>(
    [],
  );
  const activeNotification = notificationQueue[0] ?? null;
  const dismissNotification = useCallback(() => {
    setNotificationQueue(prev => prev.slice(1));
  }, []);

  // Auto-dismiss the current banner after 4 seconds
  useEffect(() => {
    if (!activeNotification) return;
    const timer = setTimeout(dismissNotification, 4000);
    return () => clearTimeout(timer);
  }, [activeNotification, dismissNotification]);

  // Set when the page's renderer process has died. That WebView can't be
  // reloaded (on Android it is unusable), so the next reload remounts it.
  const rendererGoneRef = useRef(false);
  // While the crash-loop error is up the dead WebView is not rendered at all:
  // Android crashes the app if it is used after its renderer is gone, and
  // with it unmounted every webViewRef call below finds null and does nothing.
  const [rendererDead, setRendererDead] = useState(false);
  const rendererDeathsRef = useRef(createCrashLoopGuard(3, 60_000));
  const lastBreadcrumbUrlRef = useRef<string | null>(null);
  const reportedErrorRef = useRef<WebViewErrorDetail | null>(null);

  const controllerRef = useRef<LoadRetryController | null>(null);
  if (!controllerRef.current) {
    controllerRef.current = createLoadRetryController({
      reload: hasCommitted => {
        const switching = switchingOriginRef.current;
        switchingOriginRef.current = false;
        const rendererGone = rendererGoneRef.current;
        rendererGoneRef.current = false;
        if (hasCommitted && webViewRef.current && !switching && !rendererGone) {
          webViewRef.current.reload();
        } else {
          setRendererDead(false);
          setReloadKey(key => key + 1);
        }
      },
      setRetrying: setIsRetrying,
      setError: setErrorDetail,
    });
  }
  const controller = controllerRef.current;

  useEffect(() => {
    return () => controller.dispose();
  }, [controller]);

  // Dev mode is determined automatically by React Native's __DEV__ flag.
  // __DEV__ = true in debug/Metro builds, false in release/production builds.
  const isDevMode = __DEV__;
  // The address in use. Set from storage before the WebView first mounts.
  const [baseUrl, setBaseUrl] = useState<string>(ORIGINS[0]);
  const webViewKey = `${baseUrl}-${reloadKey}`;
  const baseUrlRef = useRef(baseUrl);
  // The page the WebView is on, to reopen it after switching address.
  const currentUrlRef = useRef<string | null>(null);
  const initialPathRef = useRef('');

  // The page the WebView is on, as an `initialPath`, so a remount reopens it
  // rather than the page the app started on.
  const pathToReopen = useCallback(() => {
    const current = currentUrlRef.current;
    const path =
      (current && pathOnOurSite(current, ORIGINS)) || initialPathRef.current;
    return path === '/' ? '' : path;
  }, []);

  // The OS killed the page's renderer (out of memory, mostly, and on iOS
  // often while the app was in the background) or it crashed. Left alone that
  // is a blank white screen, so bring the page back where the user was; a
  // page that kills it over and over gets the error screen instead of a loop,
  // and its Retry opens the home page: reopening that page would only kill
  // the renderer again. initialPath changes in the same render as the remount
  // or unmount, so the dead WebView is never told to navigate.
  const handleRendererGone = useCallback(
    (platform: string, didCrash?: boolean) => {
      reportRendererGone(platform, didCrash);
      rendererGoneRef.current = true;
      // The page's own notification banner died with it.
      webBannerReadyRef.current = false;
      if (rendererDeathsRef.current.allow()) {
        setInitialPath(pathToReopen());
        controller.retry();
      } else {
        // Cleared too, so an address switch from the error screen goes home.
        currentUrlRef.current = null;
        setInitialPath('');
        setRendererDead(true);
        controller.stop(RENDERER_GONE_ERROR);
      }
    },
    [controller, pathToReopen],
  );
  // Set while switching address, so the reload remounts the WebView on the
  // new address instead of reloading the old page.
  const switchingOriginRef = useRef(false);
  const originCheckRef = useRef<Promise<void> | null>(null);
  // Debug builds only: addresses the dev menu pretends are down.
  const simulatedDownRef = useRef<Set<string>>(new Set());

  const persistGuestSessionFromCookie = useCallback(async () => {
    try {
      const cookies = await CookieManager.get(baseUrl, true);
      const guestSession = cookies?.GUEST_SESSION_ID?.value;
      if (guestSession) {
        await AsyncStorage.setItem('GUEST_SESSION_ID', guestSession);
        setStoredGuestSession(guestSession);
      }
    } catch (error) {
      console.warn('Failed to persist guest session cookie:', error);
    }
  }, [baseUrl]);

  const handleNotificationNavigationFromData = (data?: {
    [key: string]: any;
  }) => {
    if (!data) {
      return;
    }

    const rawClickAction = data.click_action;
    const rawOrderId = data.orderId;
    const rawSessionId = data.sessionId;

    const clickAction =
      typeof rawClickAction === 'string' ? rawClickAction : undefined;
    const orderId = typeof rawOrderId === 'string' ? rawOrderId : undefined;
    const sessionId =
      typeof rawSessionId === 'string' ? rawSessionId : undefined;
    let targetPath: string | null = null;
    if (clickAction) {
      // An absolute https://xmobile.com.tm/... link: open its path on the
      // address in use, which may be the relay.
      targetPath = pathOnOurSite(clickAction, LINK_ORIGINS) ?? clickAction;
    } else if (orderId) {
      targetPath = `/orders/${orderId}`;
    } else if (sessionId) {
      targetPath = `/chat?sessionId=${sessionId}`;
    }
    if (!targetPath) {
      return;
    }

    if (isWebAppReadyRef.current && webViewRef.current) {
      const payload = JSON.stringify({
        type: 'NOTIFICATION_CLICK',
        payload: { target: targetPath },
      });
      webViewRef.current.injectJavaScript(`
            (function() {
                window.dispatchEvent(new MessageEvent('message', {
                    data: ${payload}
                }));
            })();
            true;
        `);
    } else {
      setPendingClickAction(targetPath);
    }
  };

  const fetchAndCacheToken = useCallback(async (): Promise<string | null> => {
    try {
      await ensureIOSRegisteredForRemoteMessages();
      const token = await messaging().getToken();
      if (token) {
        setFcmToken(token);
        await AsyncStorage.setItem('FCM_TOKEN_CACHE', token);
        console.log('[Native] FCM Token fetched & cached:', token);

        if (isWebAppReadyRef.current && webViewRef.current) {
          const uniqueId = await DeviceInfo.getUniqueId();
          const payload = JSON.stringify({
            type: 'FCM_TOKEN_AVAILABLE',
            payload: { token, uniqueId },
          });
          webViewRef.current.injectJavaScript(`
            (function() {
              window.dispatchEvent(new MessageEvent('message', { data: ${payload} }));
            })();
            true;
          `);
        }
        return token;
      }
    } catch (error) {
      console.warn('[Native] Could not fetch FCM token:', error);
    } finally {
      fcmTokenFetchedRef.current = true;
    }
    return null;
  }, []);

  // Initial token fetch on app start
  useEffect(() => {
    const initToken = async () => {
      const cached = await AsyncStorage.getItem('FCM_TOKEN_CACHE');
      if (cached) {
        setFcmToken(cached);
      }
      fetchAndCacheToken();
    };
    initToken();
  }, [fetchAndCacheToken]);

  useEffect(() => {
    const unsubscribeOnMessage = messaging().onMessage(async remoteMessage => {
      console.log('[Native] Foreground FCM message received:', remoteMessage);

      if (
        !webBannerReadyRef.current &&
        remoteMessage.data?.type !== 'CHAT_ANSWERED'
      ) {
        const title =
          remoteMessage.notification?.title ||
          (remoteMessage.data?.title as string) ||
          'Täze bildiriş';
        const body =
          remoteMessage.notification?.body ||
          (remoteMessage.data?.body as string) ||
          'Täze bildiriş aldyňyz.';

        // Use notificationId for deduplication in the queue
        const notificationId =
          (remoteMessage.data?.notificationId as string) ||
          remoteMessage.messageId;

        setNotificationQueue(prev => {
          // Prevent duplicate notifications in the queue
          if (
            prev.some(
              notification =>
                notification.data?.notificationId === notificationId,
            )
          ) {
            return prev;
          }
          return [...prev, { title, body, data: remoteMessage.data || {} }];
        });
      }

      if (webViewRef.current && remoteMessage.data) {
        const payload = {
          type: 'FCM_FOREGROUND_MESSAGE',
          payload: remoteMessage.data,
        };
        webViewRef.current.injectJavaScript(`
          (function() {
            window.dispatchEvent(new MessageEvent('message', {
              data: ${JSON.stringify(payload)}
            }));
          })();
          true;
        `);
      }
    });

    const unsubscribeOpened = messaging().onNotificationOpenedApp(
      remoteMessage => {
        if (remoteMessage?.data) {
          handleNotificationNavigationFromData(remoteMessage.data);
        }
      },
    );

    messaging()
      .getInitialNotification()
      .then(remoteMessage => {
        if (remoteMessage?.data) {
          handleNotificationNavigationFromData(remoteMessage.data);
        }
      })
      .catch(error => {
        console.error('Failed to get initial notification:', error);
      });

    const unsubscribeTokenRefresh = messaging().onTokenRefresh(async token => {
      if (token) {
        setFcmToken(token);
        AsyncStorage.setItem('FCM_TOKEN_CACHE', token);
        if (webViewRef.current) {
          const uniqueId = await DeviceInfo.getUniqueId();
          const payload = JSON.stringify({
            type: 'FCM_TOKEN_AVAILABLE',
            payload: { token, uniqueId },
          });
          webViewRef.current.injectJavaScript(`
            (function() {
              window.dispatchEvent(new MessageEvent('message', {
                data: ${payload}
              }));
            })();
            true;
          `);
        }
      }
    });

    return () => {
      unsubscribeOnMessage();
      unsubscribeOpened();
      unsubscribeTokenRefresh();
    };
  }, []);

  useEffect(() => {
    errorDetailRef.current = errorDetail;
  }, [errorDetail]);

  // Reports a load only once the user is left on the error screen: transient
  // errors the retry loop gets past, and failures while the phone is offline,
  // are noise. HTTP errors below 500 are the server answering, not failing.
  // Once the screen clears, the next failure is a new one: a load deadline
  // fails with the same LOAD_DEADLINE_ERROR object each time.
  useEffect(() => {
    const shown = errorDetail ?? httpErrorDetail;
    if (!shown) {
      reportedErrorRef.current = null;
      return;
    }
    if (
      shown === reportedErrorRef.current ||
      isOffline ||
      !hasSeenOnboarding ||
      shown.code === RENDERER_GONE_CODE
    ) {
      return;
    }
    reportedErrorRef.current = shown;
    const ours =
      shown.url !== undefined && pathOnOurSite(shown.url, ORIGINS) !== null;
    if (errorDetail) {
      reportLoadFailure(errorDetail, 'load', ours);
    } else if (shown.code >= 500) {
      reportLoadFailure(shown, 'http', ours);
    }
  }, [errorDetail, httpErrorDetail, isOffline, hasSeenOnboarding]);

  useEffect(() => {
    setCrashKeys({ origin: baseUrl, locale });
  }, [baseUrl, locale]);

  useEffect(() => {
    httpErrorDetailRef.current = httpErrorDetail;
  }, [httpErrorDetail]);

  useEffect(() => {
    isWebAppReadyRef.current = isWebAppReady;
  }, [isWebAppReady]);

  useEffect(() => {
    canGoBackRef.current = canGoBack;
  }, [canGoBack]);

  useEffect(() => {
    hasSeenOnboardingRef.current = hasSeenOnboarding;
  }, [hasSeenOnboarding]);

  useEffect(() => {
    const backButton = () => {
      // While the onboarding overlay is up the WebView underneath is mounted
      // and prefetching, so canGoBack can go true for a page the user has
      // never seen. Consuming the press there would drive an invisible
      // WebView and swallow the gesture -- the user taps back on slide one
      // and nothing at all appears to happen. Returning false hands the press
      // to the OS, which is what happened before onboarding became an overlay
      // rather than an early return.
      if (!hasSeenOnboardingRef.current) {
        return false;
      }
      if (canGoBackRef.current && webViewRef.current) {
        webViewRef.current.goBack();
        return true;
      }
      return false;
    };
    const backHandler = BackHandler.addEventListener(
      'hardwareBackPress',
      backButton,
    );
    return () => backHandler.remove();
  }, []);

  useEffect(() => {
    const unsubscribe = NetInfo.addEventListener(state => {
      // isConnected will be false when there's no internet interface connection
      const offline = state.isConnected === false;
      setIsOffline(offline);
      setCrashKeys({ network: state.type, offline: String(offline) });
      // If internet comes back, clear the webview error so it can retry rendering
      if (!offline && (errorDetailRef.current || httpErrorDetailRef.current)) {
        controller.retryOnReconnect();
      }
    });
    return () => unsubscribe();
  }, [controller]);

  useEffect(() => {
    const loadStoredData = async () => {
      try {
        const token = await AsyncStorage.getItem('REFRESH_TOKEN');
        const savedLocale = await AsyncStorage.getItem('NEXT_LOCALE');
        const guestSession = await AsyncStorage.getItem('GUEST_SESSION_ID');
        const seenOnboarding = await AsyncStorage.getItem(ONBOARDING_SEEN_KEY);
        const origin = initialOrigin(
          await AsyncStorage.getItem(ACTIVE_ORIGIN_KEY),
          ORIGINS,
        );

        baseUrlRef.current = origin;
        setBaseUrl(origin);
        setStoredToken(token);
        setStoredLocale(savedLocale);
        setStoredGuestSession(guestSession);
        setHasSeenOnboarding(!!seenOnboarding);
        setAppStartJS(takeAppStartScript(!seenOnboarding));

        if (guestSession) {
          await CookieManager.set(origin, {
            name: 'GUEST_SESSION_ID',
            value: guestSession,
            path: '/',
            domain: cookieDomainFor(origin, isDevMode),
            expires: cookieExpiry(),
            httpOnly: true,
            secure: !isDevMode,
          });
        }
      } catch (error) {
        console.error('Failed to load storage data:', error);
      } finally {
        setIsReady(true);
      }
    };

    loadStoredData();
  }, [isDevMode]);

  const cookieDomain = isDevMode ? null : cookieDomainFor(baseUrl, false);

  useEffect(() => {
    const syncStoredGuestSessionCookie = async () => {
      if (!storedGuestSession) return;
      try {
        await CookieManager.set(baseUrl, {
          name: 'GUEST_SESSION_ID',
          value: storedGuestSession,
          path: '/',
          domain: cookieDomainFor(baseUrl, isDevMode),
          expires: cookieExpiry(),
          httpOnly: true,
          secure: !isDevMode,
        });
      } catch (error) {
        console.warn('Failed to sync stored guest session cookie:', error);
      }
    };
    syncStoredGuestSessionCookie();
  }, [storedGuestSession, baseUrl, isDevMode]);

  useEffect(() => {
    initialPathRef.current = initialPath;
  }, [initialPath]);

  // Moves the session to another address. Cookies are per host, so the login,
  // guest cart and language are copied over first: the new address's very
  // first request must already carry them, or the server would hand out a
  // fresh guest session and nginx would pick the language from the phone.
  const switchOrigin = useCallback(
    async (next: string) => {
      const domain = cookieDomainFor(next, isDevMode);
      const secure = !isDevMode;
      const expires = cookieExpiry();
      try {
        const [token, guestSession, savedLocale] = await Promise.all([
          AsyncStorage.getItem('REFRESH_TOKEN'),
          AsyncStorage.getItem('GUEST_SESSION_ID'),
          AsyncStorage.getItem('NEXT_LOCALE'),
        ]);
        if (token) {
          // As the injected script writes it: domain-wide in production,
          // host-only locally.
          await CookieManager.set(next, {
            name: 'REFRESH_TOKEN',
            value: token,
            path: '/',
            ...(isDevMode ? {} : { domain }),
            expires,
            secure,
          });
        }
        if (guestSession) {
          await CookieManager.set(next, {
            name: 'GUEST_SESSION_ID',
            value: guestSession,
            path: '/',
            domain,
            expires,
            httpOnly: true,
            secure,
          });
        }
        if (isSupportedLocale(savedLocale)) {
          // Host-only, as the web app writes it.
          await CookieManager.set(next, {
            name: 'NEXT_LOCALE',
            value: savedLocale,
            path: '/',
            expires,
            secure,
          });
        }
      } catch (error) {
        console.warn('[Origins] Could not copy cookies to', next, error);
      }

      const path = pathToReopen();
      console.log('[Origins] switching to', next, 'at', path || '/');
      await AsyncStorage.setItem(ACTIVE_ORIGIN_KEY, next);
      baseUrlRef.current = next;
      switchingOriginRef.current = true;
      setInitialPath(path);
      setBaseUrl(next);
      // Clears any error screen and shows the loader until the page is up.
      controller.retry();
    },
    [controller, isDevMode, pathToReopen],
  );

  // Asks every address for /api/ping. Switches only when the one in use is
  // down (a switch reloads the page); a better one that answers is opened at
  // the next launch. One in use that stays silent after another has answered
  // counts as down (probeAll). One check at a time: callers share the one in
  // flight.
  const checkOrigins = useCallback(
    (reason: string): Promise<void> => {
      if (originCheckRef.current) return originCheckRef.current;
      const run = (async () => {
        const active = baseUrlRef.current;
        const results = await probeAll(
          ORIGINS,
          origin =>
            simulatedDownRef.current.has(origin)
              ? Promise.resolve(false)
              : probeOrigin(origin),
          active,
        );
        const { preferred, switchNow } = decideOrigin(active, ORIGINS, results);
        console.log('[Origins]', reason, JSON.stringify(results));
        if (!preferred) return;
        if (switchNow) {
          await switchOrigin(preferred);
        } else {
          await AsyncStorage.setItem(ACTIVE_ORIGIN_KEY, preferred);
        }
      })()
        .catch(error => console.warn('[Origins] check failed:', error))
        .finally(() => {
          originCheckRef.current = null;
        });
      originCheckRef.current = run;
      return run;
    },
    [switchOrigin],
  );

  // Launch: the stored address is already loading; check in the background.
  useEffect(() => {
    if (isReady) {
      checkOrigins('launch');
    }
  }, [isReady, checkOrigins]);

  // VPN on or off, Wi-Fi to mobile data: the address that works may change.
  useEffect(() => {
    let isFirst = true;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const unsubscribe = NetInfo.addEventListener(state => {
      // The first event is the state at subscription, not a change.
      if (isFirst) {
        isFirst = false;
        return;
      }
      if (timer) clearTimeout(timer);
      if (state.isConnected === false) return;
      timer = setTimeout(() => {
        timer = null;
        checkOrigins('network');
      }, NETWORK_SETTLE_MS);
    });
    return () => {
      if (timer) clearTimeout(timer);
      unsubscribe();
    };
  }, [checkOrigins]);

  // Back from the background, perhaps after turning a VPN on or off.
  useEffect(() => {
    let previous = AppState.currentState;
    const subscription = AppState.addEventListener('change', next => {
      if (previous.match(/inactive|background/) && next === 'active') {
        checkOrigins('foreground');
      }
      previous = next;
    });
    return () => subscription.remove();
  }, [checkOrigins]);

  // Debug builds: pretend an address is down, to exercise the fallback
  // without a VPN. Toggling the one in use switches away from it.
  useEffect(() => {
    if (!__DEV__) {
      return;
    }
    ORIGINS.forEach(origin => {
      DevSettings.addMenuItem(`Toggle ${origin} down`, () => {
        const down = simulatedDownRef.current;
        if (down.has(origin)) {
          down.delete(origin);
        } else {
          down.add(origin);
        }
        console.log('[Origins] simulated down:', [...down].join(', ') || '-');
        checkOrigins('dev menu');
      });
    });
  }, [checkOrigins]);

  useEffect(() => {
    const checkAndReload = async () => {
      const currentVersion = DeviceInfo.getVersion();
      const lastVersion = await AsyncStorage.getItem('APP_VERSION');

      if (currentVersion !== lastVersion) {
        await AsyncStorage.setItem('APP_VERSION', currentVersion);
        if (webViewRef.current) {
          webViewRef.current.reload();
        }
      }
    };
    checkAndReload();
  }, []);

  // Onboarding is native-only and shows exactly once, on the first launch after
  // install -- nothing in the web app can trigger it, and there is deliberately
  // no way back into it in a release build. That leaves it untestable without a
  // reinstall, so expose a replay in the in-app dev menu (shake / Cmd+D).
  // __DEV__ only: no release build has this entry.
  useEffect(() => {
    if (!__DEV__) {
      return;
    }
    DevSettings.addMenuItem('Show onboarding again', async () => {
      await AsyncStorage.removeItem(ONBOARDING_SEEN_KEY);
      setInitialPath('');
      setHasSeenOnboarding(false);
    });
  }, []);

  const cookieInjectionJS = useMemo(() => {
    const domainAttr = cookieDomain ? `; domain=${cookieDomain}` : '';
    const secureAttr = isDevMode ? '' : '; Secure';

    // Sits outside the auth branches on purpose. This used to be written only
    // when a token existed, so a fresh install -- always the logged-out branch,
    // and the only time onboarding runs -- handed the WebView no locale at all
    // and the web app fell back to its Russian default. The native screens
    // would then be in one language and the page that followed in another.
    // `locale` is always set, since resolveLocale() ends at DEFAULT_LOCALE.
    //
    // But it is a *seed*, not an instruction: when nothing is stored, `locale`
    // is a guess read off the OS. This script runs at the start of every
    // document, so writing it unconditionally re-stamped that guess over the
    // language the user had just picked in the switcher -- and the home page
    // routes to whatever NEXT_LOCALE says (see its getServerSideProps), so the
    // choice was undone the next time they went home. Only a stored choice
    // overwrites; a guess is written just when the WebView has no NEXT_LOCALE
    // at all (fresh install, or a sign-out that emptied the cookie jar).
    //
    // Host-only, unlike REFRESH_TOKEN: the web app writes NEXT_LOCALE with no
    // domain, and a `.xmobile.com.tm` copy is a *different* cookie under RFC
    // 6265. Both were sent, the older one -- ours -- first, and both the server
    // (`cookie.parse` keeps the first of a repeated name) and `getCookie` read
    // that one, so the domain-scoped write shadowed the user's choice outright.
    const writeLocale = `document.cookie = "NEXT_LOCALE=${locale}; path=/; max-age=315360000${secureAttr}; SameSite=Strict";`;

    // Installs updating from a release that wrote the domain-scoped copy still
    // carry it, and it would go on shadowing. Expire it on the way past.
    const legacyDomainLocale = cookieDomain
      ? `document.cookie = "NEXT_LOCALE=; path=/; domain=${cookieDomain}; max-age=0; expires=Thu, 01 Jan 1970 00:00:00 GMT";`
      : '';

    const localeCookie = `
        ${legacyDomainLocale}
        ${
          isSupportedLocale(storedLocale)
            ? writeLocale
            : `if (!/(?:^|;\\s*)NEXT_LOCALE=/.test(document.cookie)) { ${writeLocale} }`
        }`;

    if (storedToken) {
      return `
        document.cookie = "REFRESH_TOKEN=${storedToken}; path=/${domainAttr}; max-age=315360000${secureAttr}; SameSite=Strict";
        ${localeCookie}
        ${NATIVE_FILES_FLAG_JS}
        ${NATIVE_SHARE_FLAG_JS}
        ${NATIVE_BANNER_FLAG_JS}
        ${WEB_ERROR_HOOK_JS}
        ${FIRST_PAINT_JS}
        true;
      `;
    } else {
      return `
        document.cookie = "REFRESH_TOKEN=; path=/; max-age=0; expires=Thu, 01 Jan 1970 00:00:00 GMT${secureAttr}; SameSite=Strict";
        ${
          cookieDomain
            ? `document.cookie = "REFRESH_TOKEN=; path=/; domain=${cookieDomain}; max-age=0; expires=Thu, 01 Jan 1970 00:00:00 GMT${secureAttr}; SameSite=Strict";`
            : ''
        }
        ${localeCookie}
        ${NATIVE_FILES_FLAG_JS}
        ${NATIVE_SHARE_FLAG_JS}
        ${NATIVE_BANNER_FLAG_JS}
        ${WEB_ERROR_HOOK_JS}
        ${FIRST_PAINT_JS}
        true;
      `;
    }
  }, [storedToken, storedLocale, locale, cookieDomain, isDevMode]);

  // The bridge guard runs only at document start, before any page script:
  // run again in a page that is already up, an outside page could have
  // replaced the built-ins its origin check uses and got the code.
  const documentStartJS = useMemo(
    () => `${BRIDGE_GUARD_JS}${cookieInjectionJS}`,
    [cookieInjectionJS],
  );

  // Brings the page that is up in line with a new token or locale. Only our
  // own pages get it: it carries the refresh token, and an outside page can
  // read what a script writes to document.cookie.
  useEffect(() => {
    const current = currentUrlRef.current;
    if (
      cookieInjectionJS &&
      webViewRef.current &&
      current &&
      pathOnOurSite(current, ORIGINS) !== null
    ) {
      webViewRef.current.injectJavaScript(cookieInjectionJS);
    }
  }, [cookieInjectionJS]);

  if (!isReady) {
    return <LoadingView />;
  }

  // Onboarding is an overlay, not an early return, so the WebView below it
  // mounts and loads the home page while the user is still reading the three
  // slides. That is the whole point: the first load is the slowest one the app
  // ever does (cold DNS, TLS, an uncached SSR render) and on a slow path it has
  // been measured in tens of seconds, all of which used to start only after the
  // final tap. Overlapping it with ~15s of reading hides most of that.
  //
  // Nothing about it is visible: OnboardingScreen fills the frame opaquely, and
  // the state overlays below are suppressed while it is up so a prefetch that
  // fails unattended cannot paint an error screen behind the slides.
  const showOnboarding = !hasSeenOnboarding;

  const displayedErrorDetail = errorDetail ?? httpErrorDetail;
  const overlay = showOnboarding
    ? null
    : isOffline || displayedErrorDetail
    ? 'error'
    : null;

  return (
    <View style={styles.container}>
      {activeNotification && !overlay && (
        <TouchableOpacity
          activeOpacity={0.95}
          style={styles.fcmBanner}
          onPress={() => {
            if (activeNotification.data) {
              handleNotificationNavigationFromData(activeNotification.data);
            }
            dismissNotification();
          }}
        >
          <View style={styles.fcmBannerContent}>
            <Text style={styles.fcmBannerTitle} numberOfLines={1}>
              {activeNotification.title}
            </Text>
            <Text style={styles.fcmBannerBody} numberOfLines={2}>
              {activeNotification.body}
            </Text>
          </View>
        </TouchableOpacity>
      )}
      {!rendererDead && (
        <WebView
          key={webViewKey}
          ref={webViewRef}
          source={{ uri: `${baseUrl}${initialPath}` }}
          // On iPad, WKWebView sends the desktop Safari UA ("Macintosh", no
          // "iPad"), so the server can't tell app traffic from a Mac browser.
          // detectPlatform() in src/lib/analytics/server/userAgent.ts keys on this.
          applicationNameForUserAgent={`XMobileApp/${DeviceInfo.getVersion()}`}
          sharedCookiesEnabled={true}
          thirdPartyCookiesEnabled={true}
          cacheEnabled={true}
          incognito={false}
          domStorageEnabled={true}
          onNavigationStateChange={navState => {
            setCanGoBack(navState.canGoBack);
            if (navState.url) {
              currentUrlRef.current = navState.url;
              const page = pageForLog(
                navState.url,
                pathOnOurSite(navState.url, ORIGINS) !== null,
              );
              if (page !== lastBreadcrumbUrlRef.current) {
                lastBreadcrumbUrlRef.current = page;
                breadcrumb(`page ${page}`);
              }
            }
            persistGuestSessionFromCookie();
          }}
          onShouldStartLoadWithRequest={request => {
            // iOS also asks for iframes; only the page itself moves.
            if (request.isTopFrame === false) {
              return true;
            }
            // Any other site opens in the system browser: an outside page in
            // the WebView would sit next to the bridge and the login token.
            if (isOutsideLink(request.url, ORIGINS)) {
              openOutside(request.url);
              return false;
            }
            // A link to our other address (one written into a product
            // description or a chat message): open it on the address in use,
            // where the user is logged in and which their network can reach.
            const target = redirectToActive(
              request.url,
              baseUrlRef.current,
              ORIGINS,
            );
            if (!target) {
              return true;
            }
            webViewRef.current?.injectJavaScript(
              `window.location.assign(${JSON.stringify(target)}); true;`,
            );
            return false;
          }}
          // target="_blank" and window.open. Without this, Android opened them
          // in a hidden WebView (nothing happened) and iOS in this one.
          onOpenWindow={event => {
            const url = event.nativeEvent.targetUrl;
            if (isOutsideLink(url, ORIGINS)) {
              openOutside(url);
              return;
            }
            // Onto the address in use, and onto https. A link that is
            // neither moved nor exactly ours (not a web page) goes nowhere.
            const target =
              redirectToActive(url, baseUrlRef.current, ORIGINS) ??
              (pathOnOurSite(url, ORIGINS) !== null ? url : null);
            if (target === null) {
              return;
            }
            webViewRef.current?.injectJavaScript(
              `window.location.assign(${JSON.stringify(target)}); true;`,
            );
          }}
          style={styles.webview}
          startInLoadingState={false}
          // Our own error screen covers errors; suppress react-native-webview's default.
          renderError={() => <View />}
          javaScriptEnabled={true}
          allowsInlineMediaPlayback={true}
          mediaPlaybackRequiresUserAction={false}
          onLoadStart={syntheticEvent => {
            if (syntheticEvent.nativeEvent.url) {
              currentUrlRef.current = syntheticEvent.nativeEvent.url;
            }
            // Android's RNCWebViewClient emits onLoadStart from
            // doUpdateVisitedHistory too (Next.js history.pushState) with
            // loading === false; only reset for a real document load.
            if (
              Platform.OS !== 'android' ||
              syntheticEvent.nativeEvent.loading
            ) {
              webBannerReadyRef.current = false;
            }
            httpErrorDetailRef.current = null;
            setHttpErrorDetail(null);
            controller.handleLoadStart();
          }}
          onLoad={() => {
            setPaintedKey(webViewKey);
            controller.handleLoadEnd();
          }}
          onError={syntheticEvent => {
            const { nativeEvent } = syntheticEvent;
            console.warn('WebView error: ', nativeEvent);
            breadcrumb(
              `load error ${nativeEvent.code} ${classifyWebViewError(
                nativeEvent,
              )}`,
            );

            controller.handleError({
              code: nativeEvent.code,
              description: nativeEvent.description,
              url: nativeEvent.url,
            });
            if (classifyWebViewError(nativeEvent) !== 'ignore') {
              // Perhaps this address is blocked on the user's network now.
              checkOrigins('load error');
            }
          }}
          onHttpError={syntheticEvent => {
            const { nativeEvent } = syntheticEvent;
            console.warn('WebView HTTP error: ', nativeEvent);
            breadcrumb(`http error ${nativeEvent.statusCode}`);
            const detail = {
              code: nativeEvent.statusCode,
              description: nativeEvent.description,
              url: nativeEvent.url,
            };
            httpErrorDetailRef.current = detail;
            setHttpErrorDetail(detail);
            // 502/504: the relay can't reach the server, or the server is down.
            if (nativeEvent.statusCode >= 500) {
              checkOrigins('http error');
            }
          }}
          onRenderProcessGone={event => {
            handleRendererGone('android', event.nativeEvent.didCrash);
          }}
          onContentProcessDidTerminate={() => {
            handleRendererGone('ios');
          }}
          onMessage={async event => {
            // The bridge is for our own pages. An outside site opened in the
            // WebView (a link in a product description or a chat) could
            // otherwise store its own login token, log the user out, set the
            // crash-report user or write into crash reports.
            if (pathOnOurSite(event.nativeEvent.url, ORIGINS) === null) {
              console.warn(
                '[Bridge] ignored a message from',
                pageForLog(event.nativeEvent.url, false),
              );
              return;
            }
            const message = openBridgeMessage(
              event.nativeEvent.data,
              BRIDGE_CODE,
            );
            if (message === null) {
              console.warn('[Bridge] ignored a message without the page code');
              return;
            }
            try {
              const data = JSON.parse(message);
              if (data.type === 'WEB_ERROR') {
                reportWebError(data.payload);
                return;
              }
              if (data.type === 'FIRST_PAINT') {
                if (isFirstPaintOf(data.payload, baseUrlRef.current)) {
                  setPaintedKey(webViewKey);
                  controller.handleLoadEnd();
                }
                return;
              }
              console.log('WebView Message received:', data.type);

              if (data.type === 'REQUEST_APP_VERSION') {
                // Web app is ready, now it's safe to send the version
                setIsWebAppReady(true);
                const appVersion = DeviceInfo.getVersion();
                if (webViewRef.current) {
                  const appVersionPayload = {
                    type: 'APP_VERSION',
                    payload: appVersion,
                  };
                  const onboardingPayload = {
                    type: 'ONBOARDING_STATE',
                    payload: { active: !hasSeenOnboardingRef.current },
                  };
                  const scripts: string[] = [
                    `window.dispatchEvent(new MessageEvent('message', { data: ${JSON.stringify(
                      appVersionPayload,
                    )} }));`,
                    `window.dispatchEvent(new MessageEvent('message', { data: ${JSON.stringify(
                      onboardingPayload,
                    )} }));`,
                  ];

                  if (pendingClickAction) {
                    const deepLinkPayload = JSON.stringify({
                      type: 'NOTIFICATION_CLICK',
                      payload: { target: pendingClickAction },
                    });
                    scripts.push(`window.dispatchEvent(new MessageEvent('message', {
                        data: ${deepLinkPayload}
                    }));`);
                  }

                  if (fcmToken) {
                    const uniqueId = DeviceInfo.getUniqueIdSync();
                    const tokenPayload = JSON.stringify({
                      type: 'FCM_TOKEN_AVAILABLE',
                      payload: { token: fcmToken, uniqueId },
                    });
                    scripts.push(
                      `window.dispatchEvent(new MessageEvent('message', { data: ${tokenPayload} }));`,
                    );
                  }

                  webViewRef.current.injectJavaScript(`
                    (function() {
                      ${scripts.join('\n')}
                    })();
                    true;
                  `);
                  if (pendingClickAction) {
                    setPendingClickAction(null);
                  }
                }
              } else if (data.type === 'REQUEST_FCM_TOKEN') {
                const uniqueId = await DeviceInfo.getUniqueId();
                let token = fcmToken;
                if (!token) {
                  token = await fetchAndCacheToken();
                }
                if (webViewRef.current) {
                  const payload = JSON.stringify({
                    type: 'FCM_TOKEN',
                    payload: { token: token ?? null, uniqueId },
                  });

                  webViewRef.current.injectJavaScript(`
                    (function() {
                      window.dispatchEvent(new MessageEvent('message', {
                        data: ${payload}
                      }));
                    })();
                    true;
                  `);
                }
              } else if (data.type === 'CHECK_PERMISSION') {
                const status = await checkNotificationPermission();
                if (webViewRef.current) {
                  const payload = JSON.stringify({
                    type: 'NOTIFICATION_PERMISSION_STATUS',
                    payload: { status, request: 'CHECK' },
                  });
                  webViewRef.current.injectJavaScript(`
                        window.dispatchEvent(new MessageEvent('message', { data: ${payload} }));
                        true;
                       `);
                }
              } else if (data.type === 'REQUEST_PERMISSION') {
                const status = await requestNotificationPermission();
                if (status === 'GRANTED') {
                  fetchAndCacheToken();
                }
                if (webViewRef.current) {
                  const payload = JSON.stringify({
                    type: 'NOTIFICATION_PERMISSION_STATUS',
                    payload: { status, request: 'REQUEST' },
                  });
                  webViewRef.current.injectJavaScript(`
                         window.dispatchEvent(new MessageEvent('message', { data: ${payload} }));
                         true;
                        `);
                }
              } else if (data.type === 'OPEN_NOTIFICATION_SETTINGS') {
                Linking.openSettings().catch(error => {
                  console.warn('Failed to open app settings:', error);
                });
              } else if (data.type === 'AUTH_STATE') {
                const { REFRESH_TOKEN, NEXT_LOCALE, USER_ID } = data.payload;
                setCrashUser(
                  REFRESH_TOKEN && typeof USER_ID === 'string' ? USER_ID : null,
                );
                if (REFRESH_TOKEN) {
                  await AsyncStorage.setItem('REFRESH_TOKEN', REFRESH_TOKEN);
                  setStoredToken(REFRESH_TOKEN);
                } else {
                  // Token was deleted on web side — clear everything
                  await AsyncStorage.removeItem('REFRESH_TOKEN');
                  await AsyncStorage.removeItem('FCM_TOKEN_CACHE');
                  await CookieManager.clearAll(true);
                  setStoredToken(null);
                  setFcmToken(null);
                }

                if (NEXT_LOCALE) {
                  await AsyncStorage.setItem('NEXT_LOCALE', NEXT_LOCALE);
                  setStoredLocale(NEXT_LOCALE);
                } else {
                  await AsyncStorage.removeItem('NEXT_LOCALE');
                  setStoredLocale(null);
                }
              } else if (data.type === 'LOCALE_CHOICE') {
                // Sent by the web app when the user picks a language, signed in
                // or not. Storing it is what turns the value into a choice the
                // cookie seeding above will re-assert instead of stepping on.
                const chosen = data.payload?.NEXT_LOCALE;
                if (isSupportedLocale(chosen)) {
                  await AsyncStorage.setItem('NEXT_LOCALE', chosen);
                  setStoredLocale(chosen);
                }
              } else if (
                data.type === 'SHARE_FILES' ||
                data.type === 'SAVE_FILES'
              ) {
                // Files built in the page (procurement .xlsx); see lib/nativeFiles.
                const result = await handleFilesRequest(
                  data.type === 'SHARE_FILES' ? 'share' : 'save',
                  data.payload,
                );
                if (result && webViewRef.current) {
                  webViewRef.current.injectJavaScript(
                    filesResultScript(result),
                  );
                }
              } else if (data.type === 'SHARE_LINK') {
                await handleShareLinkRequest(data.payload);
              } else if (data.type === 'WEB_BANNER_READY') {
                webBannerReadyRef.current = true;
              } else if (data.type === 'LOGOUT') {
                setCrashUser(null);
                await AsyncStorage.removeItem('REFRESH_TOKEN');
                await AsyncStorage.removeItem('FCM_TOKEN_CACHE');
                await AsyncStorage.removeItem('NEXT_LOCALE');
                await AsyncStorage.removeItem('GUEST_SESSION_ID');
                await CookieManager.clearAll(true);
                setStoredToken(null);
                setStoredLocale(null);
                setStoredGuestSession(null);
                setFcmToken(null);
              }
              await persistGuestSessionFromCookie();
            } catch (err) {
              console.error('Failed to parse WebView message:', err);
            }
          }}
          // The app's start time goes to the launch's first WebView only. The key
          // above includes reloadKey, so this never changes the script of a
          // WebView that is already open.
          injectedJavaScriptBeforeContentLoaded={
            reloadKey === 0 ? appStartJS + documentStartJS : documentStartJS
          }
        />
      )}
      {!showOnboarding &&
        !overlay &&
        (isRetrying || paintedKey !== webViewKey) && <LoadingView />}
      {overlay === 'error' ? (
        <View style={styles.stateContainer}>
          <View style={[styles.iconCircle, { backgroundColor: FILL }]}>
            <WifiOff width={52} height={52} color={ICON_MUTED} />
          </View>
          <Text style={styles.stateTitle}>{t.connectionErrorTitle}</Text>
          <Text style={styles.stateBody}>{t.connectionErrorBody}</Text>
          <TouchableOpacity
            activeOpacity={0.85}
            style={[styles.stateButton, styles.stateButtonSpaced]}
            onPress={() => {
              NetInfo.fetch().then(state => {
                const offline = state.isConnected === false;
                setIsOffline(offline);
                if (!offline) {
                  httpErrorDetailRef.current = null;
                  setHttpErrorDetail(null);
                  controller.retry();
                  // Maybe the user just turned a VPN on or off.
                  checkOrigins('retry');
                }
              });
            }}
          >
            <RefreshCw width={18} height={18} color="#ffffff" />
            <Text style={styles.stateButtonText}>{t.retry}</Text>
          </TouchableOpacity>
          <TouchableOpacity
            activeOpacity={0.7}
            onPress={() => Linking.openURL(`tel:${SUPPORT_PHONE}`)}
          >
            <Text style={styles.stateSupportText}>{t.supportLink}</Text>
          </TouchableOpacity>
          {displayedErrorDetail && (
            <Text style={styles.stateDiagnostics}>
              {formatDiagnostics(displayedErrorDetail, Platform.OS)}
            </Text>
          )}
        </View>
      ) : null}
      {showOnboarding && (
        <View style={styles.onboardingOverlay}>
          <OnboardingScreen
            locale={locale}
            onDone={landingPath => {
              setInitialPath(landingPath ?? '');
              setHasSeenOnboarding(true);
              if (isWebAppReadyRef.current && webViewRef.current) {
                const payload = JSON.stringify({
                  type: 'ONBOARDING_STATE',
                  payload: { active: false },
                });
                webViewRef.current.injectJavaScript(`
                  window.dispatchEvent(new MessageEvent('message', { data: ${payload} }));
                  true;
                `);
              }

              // The prefetch ran unattended. If it never committed -- it
              // failed, or the 10s deadline fired while nobody was looking --
              // start the real load clean instead of dropping the user onto a
              // stale error screen the moment the slides disappear. When it did
              // commit there is nothing to do: the page is already up, and for
              // the sign-up link the initialPath change navigates the warm
              // WebView rather than remounting it.
              if (!controller.hasCommitted()) {
                controller.retry();
              }
            }}
          />
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#ffffff',
  },
  webview: {
    flex: 1,
  },
  // Above every state overlay: the prefetch behind it may legitimately be
  // loading, retrying or failing, and none of that is the user's business
  // while they are still on the slides.
  onboardingOverlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: '#ffffff',
    zIndex: 20,
  },
  loadingContainer: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: '#ffffff',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 30,
    zIndex: 10,
  },
  loadingLogo: {
    width: 300,
    height: 90,
  },
  stateContainer: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: '#ffffff',
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 40,
    zIndex: 10,
  },
  iconCircle: {
    width: 120,
    height: 120,
    borderRadius: 999,
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 26,
  },
  stateTitle: {
    fontSize: 22,
    fontWeight: '700',
    color: INK,
    marginBottom: 10,
    textAlign: 'center',
  },
  stateBody: {
    fontSize: 15,
    lineHeight: 23,
    color: MUTED,
    textAlign: 'center',
    marginBottom: 26,
  },
  stateButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    height: 52,
    paddingHorizontal: 34,
    borderRadius: 15,
    backgroundColor: NAVY,
  },
  stateButtonSpaced: {
    marginBottom: 12,
  },
  stateDiagnostics: {
    marginTop: 18,
    fontSize: 11,
    color: ICON_MUTED,
  },
  stateButtonText: {
    color: '#ffffff',
    fontSize: 15,
    fontWeight: '600',
    textAlign: 'center',
  },
  stateSupportText: {
    fontSize: 13,
    fontWeight: '600',
    color: MUTED,
  },
  fcmBanner: {
    position: 'absolute',
    // Offsets are inset-free: AppFrame already pads past the system bars, so
    // this is 12pt in from the safe area rather than from the screen edge.
    top: 12,
    left: 12,
    right: 12,
    zIndex: 100,
    backgroundColor: NAVY,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.14)',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.2,
    shadowRadius: 12,
    elevation: 10,
  },
  fcmBannerContent: {
    paddingVertical: 14,
    paddingHorizontal: 16,
  },
  fcmBannerTitle: {
    color: '#ffffff',
    fontSize: 15,
    fontWeight: '600',
    marginBottom: 4,
  },
  fcmBannerBody: {
    color: 'rgba(255,255,255,0.82)',
    fontSize: 14,
    lineHeight: 18,
  },
});

export default WebAppScreen;
