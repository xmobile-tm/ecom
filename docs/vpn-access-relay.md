# Plan: reaching xmobile.com.tm over a VPN

Status:

- A relay is running and tested.
- The browser track is waiting on Telekom.
- The mobile app track is planned, not built.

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
- Setup script: `scripts/relay/setup-relay.sh`.
  - Forwards `xmobile.com.tm` and `www` to the VM without decrypting.
  - Any other request gets a "Relay reachable" test page.
- The server currently runs a test mode instead: opening the bare IP shows the real site, which the relay decrypts with a self-signed certificate.
- Test results:
  - The relay reaches the VM on ports 80 and 443.
  - The site loads through the relay from the UK.
  - Phones in TM reach the relay with the VPN on and with it off.

## Track 1: browsers (needs Telekom)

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

The relay gets a real Let's Encrypt certificate for its bare IP. These last about 6 days and renew automatically, so there's no domain and no certificate warning. We still need to confirm this works for our server before relying on it.

1. **Relay: make it production-ready**
   - Get the IP certificate and set up automatic renewal.
   - Run as a proper proxy: decrypt with the relay's own certificate and forward to the VM. The certificate for `xmobile.com.tm` never leaves the VM.
   - Pass the visitor's real IP to the VM, and make the VM's nginx trust it.
   - Forward chat (`/ws/`).
   - Cache images on the relay.
   - Tell search engines not to index the relay (`X-Robots-Tag: noindex`).
   - Reserve the relay's IP in Hetzner, so it survives rebuilding the server.
2. **Web app: work properly at a second address**
   - Remove hard-coded `xmobile.com.tm` from links, redirects, the chat URL, API addresses, the allowed-origins list (CORS) and the nginx language redirect. Use whichever address the page was loaded from.
   - Keep `xmobile.com.tm` as the official address in pages, for search engines.
   - Drop the test mode's link-rewriting hack.
3. **Mobile app: fallback logic**
   - On launch, check both addresses at once with a 2–3 second timeout and use the first that answers, preferring `xmobile.com.tm`.
   - Check again when the network changes (VPN on or off) and when the app returns to the foreground.
   - If a page fails to load mid-session, switch addresses and reload.
   - `mobile/src/screens/WebAppScreen.tsx` hard-codes the address and its cookie domain. Make both follow the active address.
   - When switching address, copy the login cookie across, so users stay logged in.
   - Links and notification taps open on the active address, and the relay counts as part of the app, not an external site.
   - Ship relay addresses as a list in the app, so a second relay can be added later. The app can also fetch an updated list from whichever address works.
4. **Test**
   - A debug build that treats `xmobile.com.tm` as unreachable, to exercise the fallback.
   - A real build in TM on Android and iPhone, with the VPN on and off: logging in, checking out, chat and opening a notification.
5. **Release**
   - Google Play and Apple TestFlight first, then everyone.
   - Only users who update get the fix, so consider prompting older versions to update.

Order of work: relay, then web app, then mobile app. Each step can be tested on its own.

## Rejected

- **A second domain:** gets mixed up with the main one.
- **Asking Telekom to hand the domain's DNS to our own servers:** too big an ask.
- **Getting VPN providers to route `.tm` sites around the VPN:** not feasible.
- **A copy of the site and database abroad:** orders, stock and chat would split across two places.

## Risks

- Telekom refuses the second address, which is likely. Browser users then stay unfixed.
- With two addresses, the first page load is slow for VPN users whose browser tries the blocked address first.
- The relay's IP gets blocked later. A second relay at another provider is cheap insurance.
- The relay's certificate fails to renew. Monitor it, for example in the batch runner's healthcheck.

## Later / fallback ideas

- **Alt-Svc:** an HTTP header that tells returning visitors' browsers they can also reach our site via the relay's IP (using HTTP/3). It needs nothing from Telekom. Worth testing early.
- **Service worker:** for returning visitors, it catches failed page loads and fetches through the relay. Only if Telekom refuses.
