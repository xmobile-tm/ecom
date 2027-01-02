import {
  hasInAppHistory,
  recordNavigation,
  resetInAppHistoryForTests,
} from '@/pages/lib/inAppHistory';
import { beforeEach, describe, expect, it } from 'vitest';

describe('inAppHistory', () => {
  beforeEach(() => {
    resetInAppHistoryForTests();
  });

  it('starts with no in-app history', () => {
    expect(hasInAppHistory()).toBe(false);
  });

  it('does not count shallow navigations', () => {
    recordNavigation({ shallow: true });

    expect(hasInAppHistory()).toBe(false);
  });

  it('counts normal navigations', () => {
    recordNavigation({});

    expect(hasInAppHistory()).toBe(true);
  });

  it('counts navigations with shallow explicitly false', () => {
    recordNavigation({ shallow: false });

    expect(hasInAppHistory()).toBe(true);
  });

  it('resets recorded history for tests', () => {
    recordNavigation({});
    expect(hasInAppHistory()).toBe(true);

    resetInAppHistoryForTests();
    expect(hasInAppHistory()).toBe(false);
  });
});
