let inAppNavigations = 0;

export function recordNavigation(options: { shallow?: boolean }): void {
  if (options?.shallow) return;
  inAppNavigations += 1;
}

export function hasInAppHistory(): boolean {
  return inAppNavigations > 0;
}

export function resetInAppHistoryForTests(): void {
  inAppNavigations = 0;
}
