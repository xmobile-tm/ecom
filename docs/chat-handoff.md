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
