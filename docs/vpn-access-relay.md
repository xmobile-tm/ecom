# Plan: reaching xmobile.com.tm over a VPN

Status:

- A relay is running and tested, reachable at `https://xmobiletm.com`.
- Telekom refused to add the relay's IP to `xmobile.com.tm` (2026-12-10). We keep two domains and advertise both:
  - `xmobile.com.tm` for people in TM without a VPN;
  - `xmobiletm.com` for VPN users.
- We'll encourage users to install the mobile app, which picks whichever address works.
- Next: the "Before advertising xmobiletm.com" list below, then the remaining "To do" items under Track 2, step 1.
- The mobile app track is planned, not built.

## Before advertising xmobiletm.com

1. **Chat:** done in code (#578). Still needs the phone test described under Track 2, step 1.
2. **Link previews:** the relay strips `https://xmobile.com.tm` from every response, which leaves `og:image`, `og:url` and `canonical` as bare paths (`/logo/...jpeg`). Telegram, WhatsApp and similar apps then show no image for shared `xmobiletm.com` links. Fix in the infra repo: rewrite to `https://xmobiletm.com` instead of an empty string. Search engines still ignore the relay because of its robots.txt.
3. **Relay capacity:** check the relay's size and traffic allowance against the expected campaign traffic. Do image caching (Track 2, step 1) before a big campaign, so images don't all cross the slow link into TM.
4. **Wording:** VPN use is legally sensitive in TM. Consider presenting `xmobiletm.com` as the address for customers abroad rather than telling people to use a VPN.

## Problem

- Most people in Turkmenistan use a VPN (for Instagram, TikTok and so on). They find us there, tap the link, and the site never loads.
- Every VPN user among our ~10 admins is affected.
- Our VM is on Telekom's cloud (`216.250.13.115`). Many foreign networks can reach it (44 of 60 test points worldwide connected on port 443, including Hetzner, Russia, Turkey, Iran and the Netherlands). Others, and the VPNs used in TM, are dropped at the border.
- Likely cause: whoever controls which VPNs work in TM also blocks those VPNs' addresses from opening connections into TM. That's simple to do with a stateful firewall. This is a guess and is unconfirmed.

## The relay (done)

- Hetzner CX23 in Nuremberg, `xmobile-relay-1`, `78.18.11.198`.
  - $8.51 a month including IPv4, billed hourly.
  - Lives in Hetzner project `xmobile-relay`.
- It runs no app, database or copy of the site. It only forwards traffic to the VM.
- Its config, setup script and operating notes live in the private [`xmobile-tm/infra`](https://github.com/xmobile-tm/infra) repo (`relay/`), next to the VM's nginx config (`ecom/nginx`). Merging to that repo's `main` deploys them, and a failed check rolls the deploy back automatically.
- Routing:
  - `xmobile.com.tm` and `www` pass through to the VM without being decrypted.
  - `xmobiletm.com` is the relay's own domain. The relay decrypts it with its own Let's Encrypt certificate and forwards it to the VM. Search engines are told not to index it.
  - The bare IP shows the site in test mode, with a self-signed certificate.
- The relay passes each visitor's real IP to the VM, and the VM trusts it only from the relay's addresses.
- An hourly check fails, and GitHub emails, if any of these breaks: the real IP (for example if the relay's IP changes), the certificate's renewal, or passthrough.
- Domain `xmobiletm.com`:
  - Registered at Squarespace, with DNS hosted at Hetzner.
  - TM's own DNS filters many foreign domains, so the domain may not resolve inside TM without a VPN. That's fine: it's meant for VPN users, whose DNS goes through the VPN.
- Test results:
  - The relay reaches the VM on ports 80 and 443.
  - The site loads through the relay from the UK.
  - Phones in TM reach the relay with the VPN on and with it off.

## Track 1: browsers (Telekom refused)

Telekom refused this on 2026-12-10, so browsers use the second domain instead (see Status). Kept for the record.

- **Ask:** Telekom adds the relay's IP as a second address for `xmobile.com.tm`. That's one DNS line.
- A browser gets both addresses and falls back to the other if one fails:
  - **VPN users:** the VM is blocked for them, so they end up on the relay, which forwards to the VM.
  - **Local users who land on the relay:** the relay sees a Turkmen address and redirects them to `www.xmobile.com.tm`, which points only to the VM, so the rest of the visit goes direct.
- **Before asking (optional):** simulate the two-address answer on test devices (hosts file or custom DNS). Time the first page load, with the VPN on and off, on Chrome for Android, iPhone Safari and desktop Chrome.
- **Web app changes if Telekom agrees:**
  - `www` serves the site rather than redirecting to the main address.
  - Login cookies get `Domain=.xmobile.com.tm`, so one login works on both names.
  - nginx on the VM trusts the real visitor IP the relay passes along (PROXY protocol).
  - Chat (`/ws/`) goes through the relay.
- **If Telekom refuses:**
  - try Alt-Svc first (see "Later / fallback ideas");
  - then the service worker.

## Track 2: mobile app (no Telekom needed)

The app tries `xmobile.com.tm`, and if it fails or is slow, loads the site from the relay instead. The address the app uses is invisible to users, so a second address isn't confusing there.

The relay is reached at its own domain, `xmobiletm.com`, with a normal Let's Encrypt certificate. This replaces the earlier idea of a short-lived certificate for the bare IP. If the relay's IP gets blocked, we point the domain at a new relay without shipping a new app version.

1. **Relay: make it production-ready**
   - Done:
     - Domain `xmobiletm.com` with a Let's Encrypt certificate that renews automatically.
     - Runs as a proper proxy for that domain: decrypts with its own certificate and forwards to the VM. The certificate for `xmobile.com.tm` never leaves the VM.
     - Tells search engines not to index the relay (`X-Robots-Tag: noindex` and a robots.txt that blocks everything).
     - The relay's IPs are reserved in Hetzner, so they survive rebuilding the server.
     - The VM sees each relay visitor's real IP, so logs, rate limits, analytics and abuse tracking all work.
   - To do:
     1. **Chat (`/ws/`):** the browser now opens the chat socket on the host the page came from (`getWsBaseUrl` in `src/lib/ApiEndpoints.ts`). Before, it was hard-coded to `wss://xmobile.com.tm`, which is blocked for VPN users and which the relay's link rewriting doesn't catch. The relay already forwards WebSocket upgrades (`wss://xmobiletm.com/ws/` answers `101`). Still to do: test it on a phone in TM with the VPN on, as a user and as an admin. Check messages both ways, reconnecting after a network change, images, and push notifications.
     2. **Image caching:** cache `/media` and Next.js static files (`/_next/static`) on the relay, so repeat loads don't cross the slow link into TM.
     3. **Drop the link-rewriting hack:** the relay rewrites `https://xmobile.com.tm` in responses (`sub_filter`) so links stay on the relay. It's fragile and turns off compression (`Accept-Encoding ""`). Remove it once step 2 removes the hard-coded address from the web app.
2. **Web app: work properly at a second address**
   - Remove hard-coded `xmobile.com.tm` from links, redirects, the chat URL, API addresses, the allowed-origins list (CORS) and the nginx language redirect. Use whichever address the page was loaded from.
   - Keep `xmobile.com.tm` as the official address in pages, for search engines.
   - Links we send outside the site (SMS, push notifications, emails) keep `xmobile.com.tm`. VPN users can't open them in a browser, so the mobile app should open them on whichever address works.
   - Drop the test mode's link-rewriting hack.
3. **Mobile app: fallback logic**
   - On launch, check both addresses at once with a 2–3 second timeout and use the first that answers, preferring `xmobile.com.tm`.
   - Check again when the network changes (VPN on or off) and when the app returns to the foreground.
   - If a page fails to load mid-session, switch addresses and reload.
   - `mobile/src/screens/WebAppScreen.tsx` hard-codes the address and its cookie domain. Make both follow the active address.
   - When switching address, copy the login cookie across, so users stay logged in.
   - Links and notification taps open on the active address, and the relay counts as part of the app, not an external site.
   - Add `xmobiletm.com` everywhere the app allows or recognizes our host: the WebView's allowed hosts, deep and universal links (Android `assetlinks.json`, iOS `apple-app-site-association`, served on both domains), and notification links.
   - Ship relay addresses as a list in the app, so a second relay can be added later. The app can also fetch an updated list from whichever address works.
4. **Test**
   - A debug build that treats `xmobile.com.tm` as unreachable, to exercise the fallback.
   - A real build in TM on Android and iPhone, with the VPN on and off: logging in, checking out, chat and opening a notification.
5. **Release**
   - Google Play and Apple TestFlight first, then everyone.
   - Only users who update get the fix, so consider prompting older versions to update.

Order of work: relay, then web app, then mobile app. Each step can be tested on its own.

## Rejected

- ~~**A second domain for browsers:** people would mix it up with the main one.~~ Reversed on 2026-12-10 after Telekom refused Track 1: we now advertise `xmobiletm.com` alongside `xmobile.com.tm`.
- **Asking Telekom to hand the domain's DNS to our own servers:** too big an ask.
- **Getting VPN providers to route `.tm` sites around the VPN:** not feasible.
- **A copy of the site and database abroad:** orders, stock and chat would split across two places.

## Risks

- Two advertised addresses can confuse people. The mobile app hides this, so push people towards it.
- With two addresses, the first page load is slow for VPN users whose browser tries the blocked address first.
- The relay's IP gets blocked later. A second relay at another provider is cheap insurance.
- The relay's certificate fails to renew. The hourly Relay check in the infra repo fails 14 days before it expires.

## Later / fallback ideas

- **Alt-Svc:** an HTTP header that tells returning visitors' browsers they can also reach our site via the relay's IP (using HTTP/3). It needs nothing from Telekom. Worth testing early.
- **Service worker:** for returning visitors, it catches failed page loads and fetches through the relay. Only if Telekom refuses.
