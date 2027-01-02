import type { SuggestionHandler } from './types';

const handlers = new Map<string, SuggestionHandler>();

/** Registering an action again replaces it (hot reload, tests). */
export function registerSuggestionHandler(handler: SuggestionHandler): void {
  handlers.set(handler.action, handler);
}

export function getSuggestionHandler(
  action: string,
): SuggestionHandler | undefined {
  return handlers.get(action);
}
