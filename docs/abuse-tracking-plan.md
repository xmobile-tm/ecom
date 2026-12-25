# Plan: tracking and blocking abusive devices

Status: discussed 2026-12-08, not started.

## Problems

1. **Abusive real people:** fake orders, junk chats and similar.
2. **Competitors** who watch our prices through the UI or the API.
3. **Bots.**

## Decisions

- #1 and #2 share one foundation: a stable identity for each visitor, a log of what each identity does, and an admin dashboard that rates abuse risk.
- #3 is dropped for now. Heavy device checks could hurt real users, and third-party CAPTCHAs can't load from TM anyway.
- Rate limiting is postponed.
- The phone number is **not** used to identify anyone. We don't verify it, so people can type anything.
- Reading the SIM's phone number isn't worth building:
  - in a browser and on iOS it's impossible;
  - on Android it needs a runtime permission and often comes back empty, because many carriers never write the number to the SIM.
- Competitors can't actually be stopped, because prices are public. The aim for #2 is to **learn** who is watching. Blocking them achieves little because they just switch devices.

## Identity model

- **Device:**
  - In the mobile app: the native unique ID (`DeviceInfo.getUniqueId()`, already used in `mobile/src/screens/WebAppScreen.tsx`).
  - On the web: the analytics `xa_vid` cookie (`src/lib/analytics/`). It's weak, because clearing storage or opening incognito resets it.
- Each request records `deviceId`, the account if logged in (scammers usually aren't), and the IP.
- Devices that share an account, or keep showing up from the same IP, can be grouped into a cluster.
- Blocks target a **device** or an **account**. The IP is evidence only and is never used to auto-block, because many TM users share one IP through NAT.

## Tasks

1. **Device capture**
   - The mobile app passes its native ID to the web app through the existing cookie-injection JS.
   - The web uses `xa_vid`.
   - The server resolves both into a `Device` row (first seen, last seen, platform, user agent, last IP, linked accounts).
2. **Link actions to devices**
   - Add `deviceId` and IP to `UserOrder`, `ChatSession` and `AnalyticsEvent`.
   - Orders and chats come first.
3. **Daily device stats** (batch-runner job): per device per day, count visits, product views, distinct products viewed, orders placed, orders cancelled or never confirmed, and chats opened.
4. **Risk scoring**
   - Rule-based, and every flag carries its reason, e.g. "18 visits a day for 7 days, 0 orders" or "4 orders this week, all cancelled".
   - Thresholds live in config, so they can be tuned without a deploy.
   - Two separate scores: **abuser** (#1) and **watcher** (#2).
5. **Admin dashboard**
   - A list of devices ranked by score, with filters.
   - A detail page per device: its timeline of visits, orders and chats, plus linked accounts, IPs and related devices.
6. **Blocking**
   - A `Block` table: target (a device or an account), reason, the admin who set it, and an optional expiry.
   - Enforced on order creation, chat creation and login. Browsing stays open to blocked devices.
   - Every block and unblock is logged in `AdminActivity`.
   - Add a "block" action on the admin's order and chat screens.
7. **What a blocked person sees** (open question):
   - a clear "contact support" message, or
   - a silent soft-fail: their orders are accepted but quietly flagged and never processed, which delays the moment an abuser realises they're blocked and switches devices.

**Suggested order:** 1 → 2 → 6 → 3 → 4 → 5. Manual blocking works early; scoring and the dashboard follow.
