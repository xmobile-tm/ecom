/**
 * Where a chat session opens: staff work in /admin/chat, everyone else uses
 * the customer /chat page. Pure so server, ws-server and browser can share it.
 */
export function chatPath(sessionId: string, isStaff: boolean): string {
  const id = encodeURIComponent(sessionId);
  return isStaff ? `/admin/chat?session=${id}` : `/chat?sessionId=${id}`;
}
