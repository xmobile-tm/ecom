// @vitest-environment jsdom

import PlatformContextProvider, {
  usePlatform,
} from '@/pages/lib/PlatformContext';
import { theme } from '@/pages/lib/utils';
import { ThemeProvider } from '@mui/material/styles';
import { act } from '@testing-library/react';
import { createElement } from 'react';
import { hydrateRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

const seen: string[] = [];
function Probe() {
  const platform = usePlatform();
  seen.push(platform);
  return createElement('p', null, platform);
}
const app = () =>
  createElement(
    ThemeProvider,
    { theme },
    createElement(PlatformContextProvider, null, createElement(Probe)),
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
});
