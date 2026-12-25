# Handoff for the chat engineer

Things found during other work that need a change in chat code.

## Dates that do not follow the site language

The admin test run of 2026-12-22 reported English-style dates ("12/22/2026") in
chat while the site language is Russian. Not changed, chat code was off limits.
Both the customer chat and the admin chat panel use these components.

- `src/pages/components/chat/ChatWindow.tsx`, day separator:
  `date.toLocaleDateString()` uses the browser's language.
- `src/pages/components/chat/ChatBubble.tsx`, message time:
  `toLocaleTimeString([], ...)` uses the browser's language.
- `src/pages/components/chat/ChatSessionList.tsx`, `formatLastActiveDate`: passes
  the locale on, but browsers have no Turkmen date data, so `tk`/`ch` times and
  older-year dates can still come out in the browser's language. It also
  defaults to `en`.

`formatDate` in `src/pages/orders/lib/utils.ts` shows how order dates handle all
five languages (Turkmen is written by hand with `TK_MONTHS_SHORT`).

## Helper role

A `HELPER` must chat like any customer and must not act as support. Today the
chat code knows only `FREE`, `ADMIN` and `SUPERUSER`. Found by reading, not
tried live.

- `src/pages/api/chat/session.page.ts`: GET and POST accept only `FREE` as a
  customer, so a Helper gets 403 and cannot open a chat. Treat `HELPER` as a
  customer there.
- A Helper should also see the admin chats, read-only (the admin page
  `/admin/chat` already opens for them, but its list stays empty because of the
  403 above). For example: GET with `adminPanel=1` returns every session to a
  Helper; without it, only their own. Replying as support stays staff only.
  Reading a conversation needs more than the list:
  - `verifySessionParticipant` (`src/ws-server/lib/utils.ts`) lets a Helper join
    only their own chats. Letting them into others for reading also needs the
    send and `session_relay` paths in `ws-server/index.ts` to refuse a Helper
    there, since both rely on the same check.
  - `AdminChatPanel` shows the "End chat" button and `ChatWindow` the message
    box to whoever opens a chat, so both must be hidden from a Helper there.
    `ChatSessionList` shows closed chats to staff only.
  - New messages reach only staff sockets (`adminConnections`).
- Same file, PATCH: only `FREE` is refused. A Helper is already turned away
  before the route, in `src/pages/api/utils/authMiddleware.ts`
  (`isHelperChatStatusWrite`, coded 403), so nothing is open today. When the
  route is changed, refuse everyone who is not staff (`isStaffGrade`); the
  check in `authMiddleware.ts` can then go.
- `src/ws-server/messageSchemas.ts` rejects `senderRole: 'HELPER'`, and
  `ChatContext` sends the account's own role. So a Helper cannot send even in
  an open chat. Store their message as `FREE`: chat screens treat only `FREE`
  as the customer's side (`ChatBubble`, `ChatSessionList`, the sender name
  lookup in `ws-server/index.ts`).
- `ChatSessionList` and `src/pages/lib/hooks/useChatHeaderPresence.ts` find the
  customer of a chat by `grade === 'FREE'`. Include `HELPER`.
- `src/ws-server/lib/utils.ts` picks who to notify by `grade === 'FREE'`. Count a
  Helper as a customer there too.
- `sendMessage` in the same file removes the staff member's name
  (`withoutStaffName`) only for `FREE` sockets, so a Helper chatting as a
  customer would see who answers. Remove it for Helpers too.

### Hidden for a Helper until the chat works for them

Re-enable these once the items above are done (each one is an `isHelperGrade`
check; `tests/client/HelperShop*.client.test.ts` covers them):

- `src/pages/components/Layout.tsx`: the floating chat button (`ChatWidget`) is
  not mounted.
- `src/pages/components/Footer.tsx`: the "Support Chat" link is left out.
- `src/pages/support.page.tsx`: the "Open chat" card (phone) and link (web) are
  left out.
- `src/pages/components/NotificationMenu.tsx`: clicking a chat notification only
  marks it read, without opening `/chat`.

Still reachable for a Helper, not changed: the `/chat` page by its address, and
the browser notification click in `src/pages/lib/serviceWorker.ts`.
