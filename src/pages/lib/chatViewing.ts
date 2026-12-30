let viewedChatSessionId: string | null = null;

export function setViewedChatSession(sessionId: string | null): void {
  viewedChatSessionId = sessionId;
}

export function getViewedChatSession(): string | null {
  return viewedChatSessionId;
}
