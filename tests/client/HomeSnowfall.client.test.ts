// @vitest-environment jsdom

import HomeSnowfall from '@/pages/components/seasonal/HomeSnowfall';
import { screen } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from './helpers/renderWithProviders';

// Stand in for the lazily loaded canvas so the test sees it synchronously.
vi.mock('next/dynamic', () => ({
  default: () => () => createElement('canvas', { 'data-testid': 'snow' }),
}));

const setReducedMotion = (matches: boolean) =>
  vi.spyOn(window, 'matchMedia').mockImplementation(
    (query: string) =>
      ({
        matches: query.includes('reduce') && matches,
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      }) as MediaQueryList,
  );

describe('HomeSnowfall', () => {
  afterEach(() => {
    document.documentElement.removeAttribute('data-event');
    vi.restoreAllMocks();
  });

  it('snows while New Year is marked on the page', async () => {
    document.documentElement.setAttribute('data-event', 'new-year');
    setReducedMotion(false);

    renderWithProviders(createElement(HomeSnowfall));

    expect(await screen.findByTestId('snow')).toBeInTheDocument();
  });

  it('stays off outside the event', () => {
    setReducedMotion(false);

    renderWithProviders(createElement(HomeSnowfall));

    expect(screen.queryByTestId('snow')).not.toBeInTheDocument();
  });

  it('stays off when the device asks for reduced motion', () => {
    document.documentElement.setAttribute('data-event', 'new-year');
    setReducedMotion(true);

    renderWithProviders(createElement(HomeSnowfall));

    expect(screen.queryByTestId('snow')).not.toBeInTheDocument();
  });
});
