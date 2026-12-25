// @vitest-environment jsdom

import PlatformContextProvider, {
  usePlatform,
  usePlatformSettled,
} from '@/pages/lib/PlatformContext';
import { theme } from '@/pages/lib/utils';
import { ThemeProvider } from '@mui/material/styles';
import { act } from '@testing-library/react';
import { createElement } from 'react';
import { hydrateRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

const seen: string[] = [];
const settled: string[] = [];
function SettledProbe() {
  settled.push(`${usePlatform()} ${usePlatformSettled()}`);
  return null as null;
}
function Probe() {
  const platform = usePlatform();
  seen.push(platform);
  return createElement('p', null, platform);
}
const app = () =>
  createElement(
    ThemeProvider,
    { theme },
    createElement(
      PlatformContextProvider,
      null,
      createElement(Probe),
      createElement(SettledProbe),
    ),
  );

async function hydrateOn(device: 'phone' | 'desktop') {
  vi.spyOn(window, 'matchMedia').mockImplementation(
    (media) =>
      ({
        matches: device === 'phone',
        media,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      }) as unknown as MediaQueryList,
  );
  const container = document.createElement('div');
  container.innerHTML = renderToString(app());
  const serverHtml = container.textContent;
  seen.length = 0;
  settled.length = 0;
  const onRecoverableError = vi.fn();
  await act(async () => {
    hydrateRoot(container, app(), { onRecoverableError });
  });
  return { container, serverHtml, onRecoverableError };
}

describe('PlatformContext', () => {
  afterEach(() => vi.restoreAllMocks());

  it('gives phones the server layout, with no second render', async () => {
    const { container, serverHtml, onRecoverableError } =
      await hydrateOn('phone');

    expect(serverHtml).toBe('mobile');
    expect(container).toHaveTextContent('mobile');
    expect(seen).toEqual(['mobile']);
    expect(onRecoverableError).not.toHaveBeenCalled();
  });

  it('switches desktops to web after a clean hydration', async () => {
    const { container, serverHtml, onRecoverableError } =
      await hydrateOn('desktop');

    expect(serverHtml).toBe('mobile');
    expect(container).toHaveTextContent('web');
    expect(seen).toEqual(['mobile', 'web']);
    expect(onRecoverableError).not.toHaveBeenCalled();
  });

  it.each([
    ['phone', 'mobile true'],
    ['desktop', 'web true'],
  ] as const)(
    'counts as settled on a %s only once the screen is read',
    async (device, last) => {
      await hydrateOn(device);

      expect(settled[0]).toBe('mobile false');
      expect(settled.at(-1)).toBe(last);
      expect(settled).not.toContain('web false');
    },
  );
});
