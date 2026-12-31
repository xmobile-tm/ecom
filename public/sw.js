// Service Worker for handling push notifications
// Supports iOS Safari, Android Chrome, and other major browsers
// Also handles Firebase Cloud Messaging (FCM) background messages

// Import Firebase Messaging scripts
// NOTE: Keep this version in sync with the firebase npm package in package.json
// If the CDN is unreachable (network issues, regional blocks), FCM features
// degrade gracefully — the SW continues to work for non-FCM notifications.
let firebaseLoadError = null;
try {
  importScripts(
    'https://www.gstatic.com/firebasejs/10.7.1/firebase-app-compat.js',
  );
  importScripts(
    'https://www.gstatic.com/firebasejs/10.7.1/firebase-messaging-compat.js',
  );
} catch (e) {
  firebaseLoadError = e;
  console.warn(
    '[sw.js] Firebase SDK failed to load from CDN. FCM background messages will be handled via basic push handler.',
    e,
  );
}

const CACHE_NAME = 'xmobile-notifications-v1';
const SHEET_CACHE = 'xmobile-price-sheet-v1';
const SHEET_ASSETS_PREFIX = '/__price-sheet-assets';
const SHEET_PREV_ASSETS_PREFIX = '/__price-sheet-prev-assets';
const SHEET_ASSET_DIR = '/_next/static/';
const SHEET_PATH_RE = /^(?:\/(?:en|ru|tk|ch|tr))?\/admin\/prices\/sheet$/;
const MAX_SHEET_ASSETS = 300;
const SHEET_REFRESH_TTL_MS = 5 * 60 * 1000;
// Use absolute URL for notification icons (required for mobile)
// Get the origin from the registration scope
const getNotificationIcon = () => {
  try {
    // Try to get origin from registration scope or location
    const origin =
      (self.registration && self.registration.scope
        ? new URL(self.registration.scope).origin
        : null) || self.location.origin;
    return `${origin}/logo/xm-logo.png`;
  } catch (e) {
    // Fallback to relative path if origin can't be determined
    return '/logo/xm-logo.png';
  }
};
// Badge icon for status bar - needs to be monochrome (white/transparent)
// For now, use the same icon but ideally should be a simplified monochrome version
const getBadgeIcon = () => {
  try {
    const origin =
      (self.registration && self.registration.scope
        ? new URL(self.registration.scope).origin
        : null) || self.location.origin;
    // Try to use a simplified badge icon, fallback to main icon
    return `${origin}/xm-logo-badge.png`;
  } catch (e) {
    // Fallback: use main icon if badge icon doesn't exist
    return getNotificationIcon();
  }
};
const NOTIFICATION_ICON = getNotificationIcon();
const NOTIFICATION_BADGE = getBadgeIcon();

// Install event - cache resources
self.addEventListener('install', (event) => {
  self.skipWaiting(); // Activate immediately
});

// Activate event - clean up old caches
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((cacheNames) => {
      return Promise.all(
        cacheNames
          .filter((name) => name !== CACHE_NAME && name !== SHEET_CACHE)
          .map((name) => caches.delete(name)),
      );
    }),
  );
  return self.clients.claim(); // Take control of all pages immediately
});

// Initialize Firebase for FCM
// Config will be received from main thread via postMessage
let firebaseInitialized = false;
let firebaseConfig = null;
let messagingInstance = null;

// Listen for Firebase config from main thread
self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'FIREBASE_CONFIG') {
    firebaseConfig = event.data.config;
    initializeFirebaseMessaging();
  }
});

// Store push events that arrive before Firebase is initialized
let pendingPushEvents = [];

// Process pending push events after Firebase is initialized
function processPendingPushEvents() {
  if (pendingPushEvents.length > 0 && firebaseInitialized) {
    console.log(
      `[sw.js] Processing ${pendingPushEvents.length} pending push events`,
    );
    pendingPushEvents.forEach((event) => {
      try {
        const data = event.data ? event.data.json() : null;
        if (data) {
          const title =
            data.notification?.title || data.data?.title || 'Уведомление';
          const body =
            data.notification?.body ||
            data.data?.body ||
            data.data?.content ||
            'Новое уведомление';
          const notificationId =
            data.data?.notificationId || data.data?.id || 'fcm-pending';
          const tag = data.data?.tag || notificationId;
          const silent = data.data?.silent === '1';
          const options = {
            body: body,
            icon: NOTIFICATION_ICON,
            badge: NOTIFICATION_BADGE,
            tag: tag,
            data: data.data || {},
            requireInteraction: false,
            silent: silent,
            renotify: !silent,
          };
          if (!silent) {
            options.vibrate = [200, 100, 200];
          }

          self.registration.showNotification(title, options);
        }
      } catch (e) {
        console.warn('[sw.js] Failed to process pending push event:', e);
      }
    });
    pendingPushEvents = [];
  }
}

function initializeFirebaseMessaging() {
  if (firebaseInitialized || !firebaseConfig || firebaseLoadError) {
    return;
  }

  try {
    if (typeof firebase !== 'undefined' && firebaseConfig) {
      // Check if app already exists
      let app;
      try {
        app = firebase.app();
      } catch (e) {
        // App doesn't exist, initialize it
        app = firebase.initializeApp(firebaseConfig);
      }

      messagingInstance = firebase.messaging();

      // Handle FCM background messages
      // This fires when app is in background/closed
      // NOTE: Some browsers (like Yandex) may route messages here even in foreground
      // So we also notify the main thread for foreground handling
      messagingInstance.onBackgroundMessage((payload) => {
        console.log('[sw.js] Received FCM background message:', payload);

        // Check if app is in foreground by checking for active clients
        // If in foreground, also send message to main thread for onMessage handler
        self.clients
          .matchAll({ type: 'window', includeUncontrolled: true })
          .then((clientList) => {
            if (clientList.length > 0) {
              // App is open, send message to main thread for foreground handling
              console.log(
                '[sw.js] App is in foreground, notifying main thread',
              );
              clientList.forEach((client) => {
                if (client && 'postMessage' in client) {
                  client.postMessage({
                    type: 'FCM_FOREGROUND_MESSAGE',
                    payload: payload,
                  });
                }
              });
            }
          })
          .catch((error) => {
            console.warn('[sw.js] Failed to check clients:', error);
          });

        const notificationTitle =
          payload.notification?.title || payload.data?.title || 'Уведомление';
        const notificationBody =
          payload.notification?.body ||
          payload.data?.body ||
          payload.data?.content ||
          'Новое уведомление';

        const notificationId =
          payload.data?.notificationId ||
          payload.data?.id ||
          'fcm-notification';
        const tag = payload.data?.tag || notificationId;
        const silent = payload.data?.silent === '1';
        const notificationData = {
          notificationId,
          type: payload.data?.type,
          sessionId: payload.data?.sessionId,
          orderId: payload.data?.orderId,
          click_action: payload.data?.click_action,
          ...payload.data,
        };

        const options = {
          body: notificationBody,
          icon: payload.notification?.icon || NOTIFICATION_ICON,
          badge: payload.notification?.badge || NOTIFICATION_BADGE,
          tag: tag,
          data: notificationData,
          requireInteraction: false,
          silent: silent,
          renotify: !silent,
        };
        if (!silent) {
          options.vibrate = [200, 100, 200];
        }

        // Use tag when present (e.g. chat-<sessionId>), else notificationId to prevent duplicates
        return self.registration.showNotification(notificationTitle, options);
      });

      firebaseInitialized = true;
      console.log('[sw.js] Firebase Messaging initialized successfully');

      // Process any pending push events
      processPendingPushEvents();
    }
  } catch (error) {
    console.error('[sw.js] Failed to initialize Firebase:', error);
    firebaseInitialized = false;
  }
}

// Handle push notifications (legacy/fallback)
// NOTE: This should NOT fire for FCM messages - FCM uses onBackgroundMessage
// This is only for non-FCM push notifications
self.addEventListener('push', (event) => {
  // Check if this is an FCM message
  if (event.data) {
    try {
      const data = event.data.json();
      // If it has FCM-specific fields, it's an FCM message
      if (data.from || data.messageId || data.fcmMessageId) {
        // If Firebase is initialized, onBackgroundMessage will handle this
        if (firebaseInitialized && messagingInstance) {
          console.log('[sw.js] FCM message handled by onBackgroundMessage');
          return;
        }

        // Firebase not initialized yet - standard cold start behavior
        if (firebaseConfig) {
          initializeFirebaseMessaging();
          pendingPushEvents.push(event);
          return;
        }

        // No config available - fall through to basic notification so the user doesn't miss it
        console.warn(
          '[sw.js] FCM message received without config, using basic display',
        );
      }
    } catch (e) {
      // Not JSON or can't parse, continue with legacy handling
      console.log('[sw.js] Push event data is not JSON, handling as legacy');
    }
  }

  let notificationData = {
    title: 'New message',
    body: 'You have a new notification',
    icon: NOTIFICATION_ICON,
    badge: NOTIFICATION_BADGE,
    tag: 'notification',
    data: {},
    requireInteraction: false,
    silent: false,
  };

  if (event.data) {
    try {
      const data = event.data.json();
      // An FCM push that arrives before Firebase is set up in this worker lands
      // here too. FCM nests the text under `notification` and our fields under
      // `data`, so read those before falling back to the placeholder.
      const fcmNotification = data.notification || {};
      const fcmData = data.data || {};
      notificationData = {
        title:
          data.title ||
          fcmNotification.title ||
          fcmData.title ||
          notificationData.title,
        body:
          data.body ||
          data.content ||
          fcmNotification.body ||
          fcmData.body ||
          notificationData.body,
        icon: data.icon || NOTIFICATION_ICON,
        badge: data.badge || NOTIFICATION_BADGE,
        tag:
          data.tag ||
          data.id ||
          fcmData.tag ||
          fcmData.notificationId ||
          notificationData.tag,
        data: fcmData,
        requireInteraction: data.requireInteraction || false,
        silent: Boolean(data.silent || fcmData.silent === '1'),
      };
    } catch (e) {
      // If data is text, use it as body
      notificationData.body = event.data.text() || notificationData.body;
    }
  }

  const silent = Boolean(notificationData.silent);
  const options = {
    body: notificationData.body,
    icon: notificationData.icon,
    badge: notificationData.badge,
    tag: notificationData.tag,
    data: notificationData.data,
    requireInteraction: notificationData.requireInteraction,
    silent,
    renotify: !silent,
  };
  if (!silent) {
    options.vibrate = [200, 100, 200]; // Vibration pattern for mobile
  }

  event.waitUntil(
    self.registration.showNotification(notificationData.title, options),
  );
});

// Handle notification clicks
self.addEventListener('notificationclick', (event) => {
  event.notification.close();

  const notificationData = event.notification.data || {};
  const sessionId = notificationData.sessionId;
  const orderId = notificationData.orderId;

  event.waitUntil(
    clients
      .matchAll({
        type: 'window',
        includeUncontrolled: true,
      })
      .then((clientList) => {
        // Determine the URL to navigate to based on notification type
        let url = '/';
        const isPriceStaleness = notificationData.type === 'PRICE_STALENESS';
        if (orderId) {
          url = `/orders/${orderId}`;
        } else if (sessionId) {
          // Staff pushes carry an /admin/chat link; customers get /chat
          let clickPath = null;
          try {
            clickPath = notificationData.click_action
              ? new URL(notificationData.click_action, self.location.origin)
              : null;
          } catch (e) {
            clickPath = null;
          }
          url =
            clickPath && clickPath.pathname.startsWith('/admin/chat')
              ? clickPath.pathname + clickPath.search
              : `/chat?sessionId=${sessionId}`;
        } else if (isPriceStaleness) {
          url = '/admin/prices/update';
        }

        // If there's an open window, focus it and navigate if needed
        for (let i = 0; i < clientList.length; i += 1) {
          const client = clientList[i];
          if (client.url && 'focus' in client) {
            // Check if we need to navigate to a different page
            const needsNavigation =
              (orderId && !client.url.includes(`/orders/${orderId}`)) ||
              (sessionId && !orderId && !client.url.includes(url)) ||
              (isPriceStaleness && !client.url.includes(url));

            if (needsNavigation) {
              // Try to navigate if supported (some browsers don't support navigate)
              if (
                'navigate' in client &&
                typeof client.navigate === 'function'
              ) {
                return client.navigate(url).then(() => client.focus());
              }
              // Fallback: just focus the existing window
              return client.focus();
            }
            // Already on the correct page, just focus
            return client.focus();
          }
        }
        // If no window is open, open a new one
        if (clients.openWindow) {
          return clients.openWindow(url);
        }
        return null;
      }),
  );
});

// Handle messages from the main thread
// This is used for WebSocket notifications (fallback when FCM is not available)
self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SHOW_NOTIFICATION') {
    const { notification } = event.data;
    const notificationId =
      notification.id || notification.tag || 'notification';

    // Use notification ID as tag to prevent duplicates
    event.waitUntil(
      self.registration.showNotification(notification.title || 'New message', {
        body: notification.content || notification.body,
        icon: notification.icon || NOTIFICATION_ICON,
        badge: notification.badge || NOTIFICATION_BADGE,
        tag: notificationId, // Use ID as tag to prevent duplicates
        data: {
          sessionId: notification.sessionId,
          orderId: notification.orderId,
          notificationId: notification.id,
          ...notification.data,
        },
        requireInteraction: false,
        silent: false,
        vibrate: [200, 100, 200],
      }),
    );
  }
});

// Offline shell cache for /admin/prices/sheet only.
function isDevHost(origin) {
  try {
    const hostname = new URL(origin).hostname;
    return hostname === 'localhost' || hostname === '127.0.0.1';
  } catch (e) {
    return false;
  }
}

function isSheetPath(pathname) {
  return typeof pathname === 'string' && SHEET_PATH_RE.test(pathname);
}

function normalizeSheetPath(rawPath, origin) {
  if (typeof rawPath !== 'string' || !rawPath) {
    return null;
  }
  try {
    const url = new URL(rawPath, origin);
    if (url.origin !== origin || !isSheetPath(url.pathname)) {
      return null;
    }
    return url.pathname;
  } catch (e) {
    return null;
  }
}

function normalizeSheetAsset(rawUrl, origin) {
  if (typeof rawUrl !== 'string' || !rawUrl) {
    return null;
  }
  try {
    const url = new URL(rawUrl.replace(/&amp;/g, '&'), origin);
    if (url.origin !== origin || !url.pathname.startsWith(SHEET_ASSET_DIR)) {
      return null;
    }
    return url.pathname + url.search;
  } catch (e) {
    return null;
  }
}

function isSheetReferrer(referrer, origin) {
  if (typeof referrer !== 'string' || !referrer) {
    return false;
  }
  try {
    const url = new URL(referrer, origin);
    return url.origin === origin && isSheetPath(url.pathname);
  } catch (e) {
    return false;
  }
}

function parseCacheKey(key, origin) {
  const raw = typeof key === 'string' ? key : key && key.url;
  if (!raw) {
    return null;
  }
  try {
    return new URL(raw, origin);
  } catch (e) {
    return null;
  }
}

function collectSheetAssets(html, extraAssets, origin) {
  const assets = new Set();
  const add = (raw) => {
    if (assets.size >= MAX_SHEET_ASSETS) {
      return;
    }
    const normalized = normalizeSheetAsset(raw, origin);
    if (normalized) {
      assets.add(normalized);
    }
  };

  const attrRe =
    /\s(?:src|href)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/gi;
  let match = attrRe.exec(html);
  while (match !== null) {
    add(match[1] || match[2] || match[3]);
    if (assets.size >= MAX_SHEET_ASSETS) {
      break;
    }
    match = attrRe.exec(html);
  }

  if (Array.isArray(extraAssets)) {
    for (let i = 0; i < extraAssets.length; i += 1) {
      if (assets.size >= MAX_SHEET_ASSETS) {
        break;
      }
      add(extraAssets[i]);
    }
  }

  return Array.from(assets);
}

let sheetCacheQueue = Promise.resolve();
const sheetRefreshedAt = new Map();

function isRecentlyRefreshed(sheetPath) {
  const ts = sheetRefreshedAt.get(sheetPath);
  return typeof ts === 'number' && Date.now() - ts < SHEET_REFRESH_TTL_MS;
}

// A recent copy only counts if it already holds every file the page asks for.
async function isSheetCurrent(sheetPath, extraAssets) {
  if (!isRecentlyRefreshed(sheetPath)) return false;
  if (!Array.isArray(extraAssets)) return true;
  const { origin } = self.location;
  const cache = await caches.open(SHEET_CACHE);
  const manifest = await cache.match(SHEET_ASSETS_PREFIX + sheetPath);
  if (!manifest) return false;
  const held = new Set(await manifest.json());
  return extraAssets.every((asset) => {
    const normalized = normalizeSheetAsset(asset, origin);
    return !normalized || held.has(normalized);
  });
}

async function addManifestAssets(cache, key, origin, keep) {
  const manifestRes = await cache.match(key);
  if (!manifestRes) {
    return;
  }
  try {
    const list = await manifestRes.json();
    if (Array.isArray(list)) {
      for (let j = 0; j < list.length; j += 1) {
        const normalized = normalizeSheetAsset(list[j], origin);
        if (normalized) {
          keep.add(normalized);
        }
      }
    }
  } catch (e) {
    // Ignore unreadable manifest
  }
}

async function pruneSheetAssets(cache, currentAssets, origin) {
  const keep = new Set(currentAssets);
  const allKeys = await cache.keys();
  const storedSheetPaths = new Set();

  for (let i = 0; i < allKeys.length; i += 1) {
    const parsed = parseCacheKey(allKeys[i], origin);
    if (parsed && isSheetPath(parsed.pathname)) {
      storedSheetPaths.add(parsed.pathname);
    }
  }

  const sheetPaths = Array.from(storedSheetPaths);
  for (let i = 0; i < sheetPaths.length; i += 1) {
    await addManifestAssets(
      cache,
      SHEET_ASSETS_PREFIX + sheetPaths[i],
      origin,
      keep,
    );
    await addManifestAssets(
      cache,
      SHEET_PREV_ASSETS_PREFIX + sheetPaths[i],
      origin,
      keep,
    );
  }

  for (let i = 0; i < allKeys.length; i += 1) {
    const parsed = parseCacheKey(allKeys[i], origin);
    if (!parsed || !parsed.pathname.startsWith(SHEET_ASSET_DIR)) {
      continue;
    }
    if (!keep.has(parsed.pathname + parsed.search)) {
      await cache.delete(allKeys[i]);
    }
  }
}

async function cachePriceSheet(sheetPath, extraAssets) {
  try {
    const origin = self.location.origin;
    const htmlRes = await fetch(sheetPath, {
      cache: 'no-store',
      credentials: 'same-origin',
      redirect: 'follow',
    });
    if (!htmlRes || !htmlRes.ok || htmlRes.redirected) {
      return;
    }
    const contentType =
      (htmlRes.headers && typeof htmlRes.headers.get === 'function'
        ? htmlRes.headers.get('content-type')
        : '') || '';
    if (!contentType.toLowerCase().includes('text/html')) {
      return;
    }

    const htmlText = await htmlRes.clone().text();
    const cache = await caches.open(SHEET_CACHE);

    // Same deploy (identical HTML): keep previously cached dynamic chunks from
    // the manifest so a background navigation refresh does not prune them.
    // New deploy (HTML changed): keep one previous build for the open page.
    let prevAssets = [];
    let prevBuildAssets = null;
    const prevHtmlRes = await cache.match(sheetPath);
    if (prevHtmlRes) {
      const prevHtmlText = await prevHtmlRes.text();
      const prevManifestRes = await cache.match(
        SHEET_ASSETS_PREFIX + sheetPath,
      );
      let existingManifest = [];
      if (prevManifestRes) {
        try {
          const parsed = await prevManifestRes.json();
          if (Array.isArray(parsed)) {
            existingManifest = parsed;
          }
        } catch (e) {
          existingManifest = [];
        }
      }
      if (prevHtmlText === htmlText) {
        prevAssets = existingManifest;
      } else {
        prevBuildAssets = existingManifest;
      }
    }

    const mergedExtra = Array.isArray(extraAssets)
      ? extraAssets.concat(prevAssets)
      : prevAssets;
    const assetList = collectSheetAssets(htmlText, mergedExtra, origin);
    const devHost = isDevHost(origin);

    // Dev builds reuse unhashed filenames, so re-fetch cached assets there
    const toFetch = [];
    for (let i = 0; i < assetList.length; i += 1) {
      if (devHost || !(await cache.match(assetList[i]))) {
        toFetch.push(assetList[i]);
      }
    }

    const assetFetchInit = devHost
      ? { cache: 'no-store', credentials: 'same-origin' }
      : { credentials: 'same-origin' };

    const fetched = await Promise.all(
      toFetch.map(async (assetUrl) => {
        const res = await fetch(assetUrl, assetFetchInit);
        if (!res || !res.ok || res.redirected) {
          throw new Error(`Failed to fetch sheet asset: ${assetUrl}`);
        }
        return [assetUrl, res];
      }),
    );

    // Put assets before HTML so cached HTML never references a missing file
    await Promise.all(
      fetched.map(([assetUrl, res]) => cache.put(assetUrl, res)),
    );
    if (prevBuildAssets !== null) {
      await cache.put(
        SHEET_PREV_ASSETS_PREFIX + sheetPath,
        new Response(JSON.stringify(prevBuildAssets), {
          headers: { 'Content-Type': 'application/json' },
        }),
      );
    }
    await cache.put(sheetPath, htmlRes);
    await cache.put(
      SHEET_ASSETS_PREFIX + sheetPath,
      new Response(JSON.stringify(assetList), {
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    await pruneSheetAssets(cache, assetList, origin);
    sheetRefreshedAt.set(sheetPath, Date.now());
  } catch (err) {
    console.warn('[sw.js] Failed to cache price sheet:', err);
  }
}

function enqueueSheetCache(sheetPath, extraAssets, options) {
  const skipIfRecent = Boolean(options && options.skipIfRecent);
  const run = sheetCacheQueue.then(async () => {
    if (skipIfRecent && (await isSheetCurrent(sheetPath, extraAssets))) {
      return undefined;
    }
    return cachePriceSheet(sheetPath, extraAssets);
  });
  sheetCacheQueue = run.catch(() => {});
  return run;
}

async function matchAnyCachedSheet(existingCache, pathname, origin) {
  const cache = existingCache || (await caches.open(SHEET_CACHE));
  const exact = await cache.match(pathname);
  if (exact) {
    return exact;
  }
  const keys = await cache.keys();
  for (let i = 0; i < keys.length; i += 1) {
    const parsed = parseCacheKey(keys[i], origin);
    if (parsed && isSheetPath(parsed.pathname)) {
      const fallback = await cache.match(keys[i]);
      if (fallback) {
        return fallback;
      }
    }
  }
  return null;
}

async function handleSheetNavigate(event, request, pathname, origin) {
  if (isDevHost(origin)) {
    try {
      return await fetch(request);
    } catch (networkErr) {
      try {
        const fallback = await matchAnyCachedSheet(null, pathname, origin);
        if (fallback) {
          return fallback;
        }
      } catch (e) {
        // Fall through to rethrow the original network error
      }
      throw networkErr;
    }
  }

  let cache = null;
  try {
    cache = await caches.open(SHEET_CACHE);
    const cached = await cache.match(pathname);
    if (cached) {
      // Refresh after returning cached HTML so a broken deploy cannot get stuck
      const refresh = Promise.resolve().then(() =>
        enqueueSheetCache(pathname, []),
      );
      if (typeof event.waitUntil === 'function') {
        event.waitUntil(refresh);
      }
      return cached;
    }
  } catch (e) {
    cache = null;
  }

  try {
    return await fetch(request);
  } catch (networkErr) {
    try {
      const fallback = await matchAnyCachedSheet(cache, pathname, origin);
      if (fallback) {
        return fallback;
      }
    } catch (e) {
      // Fall through to rethrow the original network error
    }
    throw networkErr;
  }
}

async function handleSheetAsset(request, assetKey, devHost) {
  if (devHost) {
    try {
      return await fetch(request);
    } catch (networkErr) {
      try {
        const cache = await caches.open(SHEET_CACHE);
        const cached = await cache.match(assetKey);
        if (cached) {
          return cached;
        }
      } catch (e) {
        // Fall through to rethrow the original network error
      }
      throw networkErr;
    }
  }

  try {
    const cache = await caches.open(SHEET_CACHE);
    const cached = await cache.match(assetKey);
    if (cached) {
      return cached;
    }
  } catch (e) {
    // Fall back to network on cache error
  }
  return fetch(request);
}

self.addEventListener('message', (event) => {
  if (!event.data || event.data.type !== 'CACHE_PRICE_SHEET') {
    return;
  }
  const sheetPath = normalizeSheetPath(event.data.path, self.location.origin);
  if (!sheetPath) {
    return;
  }
  event.waitUntil(
    enqueueSheetCache(sheetPath, event.data.assets, { skipIfRecent: true }),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (!req || req.method !== 'GET') {
    return;
  }
  const origin = self.location.origin;
  let url;
  try {
    url = new URL(req.url, origin);
  } catch (e) {
    return;
  }
  if (url.origin !== origin) {
    return;
  }

  if (req.mode === 'navigate' && isSheetPath(url.pathname)) {
    event.respondWith(handleSheetNavigate(event, req, url.pathname, origin));
    return;
  }

  if (
    url.pathname.startsWith(SHEET_ASSET_DIR) &&
    isSheetReferrer(req.referrer, origin)
  ) {
    event.respondWith(
      handleSheetAsset(req, url.pathname + url.search, isDevHost(origin)),
    );
  }
});
