# Plan: reaching xmobile.com.tm over a VPN

Status:

- A relay is running and tested, reachable at `https://xmobiletm.com`.
- Telekom refused to add the relay's IP to `xmobile.com.tm` (2026-12-10). We keep two domains and advertise both:
  - `xmobile.com.tm` for people in TM without a VPN;
  - `xmobiletm.com` for VPN users.
- We'll encourage users to install the mobile app, which picks whichever address works.
- The web app works at either address without the relay rewriting it (Track 2, step 2), and the mobile app falls back to the relay (step 3). Both are in the PR that follows #583; the relay's narrower rewriting is infra PR #8, to merge after that PR is deployed.
- Next: release the app (step 5), then tell VPN users about it.

## Before advertising xmobiletm.com

Done:

- **Chat** (#578): the socket opens on the page's own host. Tested in TM through `xmobiletm.com` as a free user and an admin, with replies from `xmobile.com.tm` and notifications.
- **Link previews** (infra #4): the relay rewrites `https://xmobile.com.tm` to `https://xmobiletm.com` rather than to a bare path, so `og:image` is absolute and messengers show the preview image. The after-deploy check verifies it.
- **Image caching** (infra #5): `/media` and `/_next/static` are cached on the relay's disk (max 10 GB of ~34 GB free; all images are ~1.5 GB). The `X-Relay-Cache` header shows `HIT` or `MISS`.
- **Compression** (infra #6): scripts, styles and JSON were sent uncompressed through the relay (the main script was 315 KB instead of 98 KB). They're now gzipped.
- **Self-hosted font** (#584): Onest ships in the repo, so builds no longer download it from Google Fonts. A bad response from Google failed a deploy on 2026-12-10.

To do:

1. **Uploads over 1 MB** (infra #7, merged): the relay kept nginx's 1 MB default body limit, while the VM allows 10 MB. Send a chat photo over 1 MB through `xmobiletm.com` to confirm.
2. **Capacity:** the relay (Hetzner CX23, 2 vCPU, 3.7 GB RAM) was 6% used on disk, with ~3 GB RAM free. Keep an eye on CPU and Hetzner's traffic allowance during a campaign.
3. **Wording:** VPN use is legally sensitive in TM. Consider presenting `xmobiletm.com` as the address for customers abroad rather than telling people to use a VPN.
4. **Alerts:** the hourly Relay check in the infra repo emails whoever owns the workflow when it fails. Make sure that's someone who will act on it.
5. **Mobile app:** the app on the stores only knows `xmobile.com.tm`, so it fails for VPN users just like the browser did. Don't tell VPN users to install the app until the version with the fallback (Track 2, step 3) is out; give them `xmobiletm.com` in the browser meanwhile. Once it is, raise the soft minimum version so older apps are prompted to update.

## Known issues through the relay

Found while reviewing the code for the second domain.

- Fixed (web and app, with infra #8 for the relay):
  - **Chat links:** `linkify` recognizes both domains and opens the link on the current host.
  - **API addresses:** the browser calls the API on the page's own host (`BASE_URL` is empty in the browser; `SITE_URL` is the official address for canonical links and the server's own fetches).
  - **Admins editing through the relay:** the relay now rewrites only the link-preview tags in pages, so API JSON (and what admins save from it) keeps `xmobile.com.tm`.
  - **Analytics:** a page on `xmobiletm.com` counts as ours, both for the locale-from-Referer lookup and for the external-referrer stat.
- **Logins don't carry between domains in browsers:** cookies are per host, so people log in separately on each address. Expected. The mobile app copies them when it switches.
- **Relay traffic isn't counted separately in analytics:** the relay sends `Host: xmobile.com.tm`. If we want that number, have the relay pass `X-Forwarded-Host` and record it.
- **Links we send out** (Slack order links, SMS, push) name `xmobile.com.tm`. The app opens push links on the address in use; in a browser, a VPN user has to open them on `xmobiletm.com` by hand.
- **The app's notification prompt** can show once more after the app switches address: its "not now" is remembered per host by the web page.
- **Telekom API isn't reachable from the relay:** `os.telecom.tm:5000` answers `403 Forbidden` from nginx to any request from the relay (and from abroad generally), even an empty login, so it appears to accept TM addresses only. Since about 2026-12-04 it returns `403` to the VM (`216.250.13.115`) as well, so the balance job fails on both hosts. Workarounds must be self-service (e.g. a new Telekom VM with a different IP); never ask Telekom for an exception.
- **Slow through the relay (Dec 2026 feedback, app on a VPN):** fixed in infra #9 and the ecom change that followed it:
  - **Relay:** reuses connections to the VM (a new TCP+TLS handshake into TM cost ~0.2 s per uncached request), fetches pages compressed (only link-preview and search bots get them uncompressed, for the og rewrite), and caches public images.
  - **Web:** product cards don't prefetch on the relay or slow connections (one 4-minute session downloaded 103 product prefetches, 1.85 MB); the favicon, logos and flags are a fraction of their old size and cached for a day.
  - **App:** stops waiting for an unreachable address 1 s after the other one answers, instead of the whole timeout.
  - Left: every page and prefetch carries the whole translation file (~94 KB of a ~103 KB product prefetch).
- Checked and fine: `Secure` cookies (the relay sends `X-Forwarded-Proto: https`), no Next.js image optimizer or middleware host checks, CORS (requests are same-origin), the nginx language redirect (relative `Location`).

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
     - Chat (`/ws/`) on the page's own host, link previews, image caching, compression (see "Before advertising xmobiletm.com").
     - Uploads up to 10 MB (infra #7).
     - Link rewriting narrowed to the link-preview tags, and API JSON fetched compressed (infra #8, after step 2 is deployed).
2. **Web app: work properly at a second address** (done)
   - Remove hard-coded `xmobile.com.tm` from links, redirects, API addresses (`BASE_URL` in `src/lib/ApiEndpoints.ts`), the allowed-origins list (CORS) and the nginx language redirect. Use whichever address the page was loaded from. The chat URL is done (#578).
   - Chat `linkify`: recognize both hosts and open links on the current host.
   - Keep `xmobile.com.tm` as the official address in pages, for search engines.
   - Links we send outside the site (SMS, push notifications, emails) keep `xmobile.com.tm`. VPN users can't open them in a browser, so the mobile app should open them on whichever address works.
   - Drop the test mode's link-rewriting hack.
3. **Mobile app: fallback logic** (done: `mobile/src/lib/origins.ts`, `WebAppScreen.tsx`, mobile/README.md). As built: the app opens the last address that worked and checks both in the background; it switches only when the address in use is down (a switch reloads the page), and otherwise opens the better address at the next launch. It copies `REFRESH_TOKEN`, `GUEST_SESSION_ID` and `NEXT_LOCALE` to the new host before switching. Deep links and universal links aren't set up in the app at all, so there was nothing to extend; the address list is fixed in the app. The plan as written:
   - **Health check:** `GET /api/ping` on both addresses at once, 3 second timeout. Accept only the real answer (`{"success":true,"message":"pong"}`), not any 200, so a block page or Wi-Fi login page can't pass. The relay forwards `/api/ping` to the VM, so a pong from it means the whole path works.
   - **Prefer `xmobile.com.tm`:** if the relay answers first, wait about 0.5 s longer for the direct address. Direct is faster and spares the relay.
   - **Don't make every launch wait:** remember the last address that worked, open it immediately, and check in the background. Switch only if the check fails.
   - **Check again** when the network changes (VPN on or off counts, via NetInfo), when the app returns to the foreground, and when a page fails to load mid-session (`onError`, or `onHttpError` with a 5xx). On a mid-session failure, switch addresses and reload.
   - **Neither answers:** reuse the current offline screen with two messages. With no network at all (NetInfo), keep "no internet". With a network but no answer from either address, say something like "can't reach xmobile, try turning your VPN on or off", with a retry button.
   - **Logins:** `mobile/src/screens/WebAppScreen.tsx` hard-codes the address (`baseUrl`) and the cookie domain `.xmobile.com.tm` (around lines 286, 556, 579, 585). Make both follow the active address. When switching, copy `REFRESH_TOKEN` and `GUEST_SESSION_ID` to the new host with CookieManager, so users stay logged in.
   - **Links:** treat both domains as the app's own, so links between them stay in the app. Push notifications carry absolute `https://xmobile.com.tm/...` links (`click_action`, from `src/lib/fcm/fcmService.ts`): keep only the path and open it on the active address.
   - Add `xmobiletm.com` everywhere the app allows or recognizes our host: the WebView's allowed hosts, deep and universal links (Android `assetlinks.json`, iOS `apple-app-site-association`, served on both domains), and notification links.
   - Keep the addresses as a list in the app, so a second relay can be added later. The app can also fetch an updated list from whichever address works.
4. **Test**
   - A debug switch that makes either address fail, to exercise the fallback without a VPN.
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
