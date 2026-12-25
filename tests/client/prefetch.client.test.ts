// @vitest-environment jsdom

import { linkPrefetchAllowed } from '@/pages/lib/prefetch';
import { afterEach, describe, expect, it, vi } from 'vitest';

function at(hostname: string, connection?: object) {
  vi.stubGlobal('location', { ...window.location, hostname });
  Object.defineProperty(navigator, 'connection', {
    value: connection,
    configurable: true,
  });
}

describe('linkPrefetchAllowed', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    Object.defineProperty(navigator, 'connection', {
      value: undefined,
      configurable: true,
    });
  });

  it('prefetches on the main address over a fast or unknown connection', () => {
    at('xmobile.com.tm', { effectiveType: '4g' });
    expect(linkPrefetchAllowed()).toBe(true);
    at('xmobile.com.tm'); // iOS: no navigator.connection
    expect(linkPrefetchAllowed()).toBe(true);
  });

  it('never prefetches on the relay', () => {
    at('xmobiletm.com', { effectiveType: '4g' });
    expect(linkPrefetchAllowed()).toBe(false);
    at('www.xmobiletm.com');
    expect(linkPrefetchAllowed()).toBe(false);
  });

  it('skips prefetching on slow or data-saving connections', () => {
    at('xmobile.com.tm', { effectiveType: '3g' });
    expect(linkPrefetchAllowed()).toBe(false);
    at('xmobile.com.tm', { effectiveType: '4g', saveData: true });
    expect(linkPrefetchAllowed()).toBe(false);
  });
});
