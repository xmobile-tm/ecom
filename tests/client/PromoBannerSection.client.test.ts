// @vitest-environment jsdom

import PromoBannerSection from '@/pages/components/PromoBannerSection';
import { StorefrontBanner } from '@/pages/lib/types';
import { fireEvent } from '@testing-library/react';
import { createElement } from 'react';
import { describe, expect, it } from 'vitest';

import { renderWithProviders } from './helpers/renderWithProviders';

function makeBanner(
  overrides: Partial<StorefrontBanner> = {},
): StorefrontBanner {
  return {
    id: 'banner-1',
    imgUrl: '/images/banners/a.jpg',
    redirectUrl: null,
    ...overrides,
  };
}

describe('PromoBannerSection', () => {
  it('renders nothing when there are no banners', () => {
    const { container } = renderWithProviders(
      createElement(PromoBannerSection, { banners: [] }),
    );
    expect(container).toBeEmptyDOMElement();
  });

  it('renders a single banner without a link when there is no redirect', () => {
    const { container } = renderWithProviders(
      createElement(PromoBannerSection, { banners: [makeBanner()] }),
    );
    expect(container.querySelector('a')).toBeNull();
    expect(container.querySelector('img')).not.toBeNull();
  });

  it('wraps the single banner image in a link when a redirect URL is set', () => {
    const { container } = renderWithProviders(
      createElement(PromoBannerSection, {
        banners: [makeBanner({ redirectUrl: '/category/phones' })],
      }),
    );
    const link = container.querySelector('a');
    expect(link).not.toBeNull();
    expect(link?.getAttribute('href')).toBe('/category/phones');
  });

  it('does not render a slider for a single banner', () => {
    const { container } = renderWithProviders(
      createElement(PromoBannerSection, { banners: [makeBanner()] }),
    );
    expect(container.querySelector('.slick-slider')).toBeNull();
  });

  it('renders each banner as a real (non-cloned) slide when there are multiple', () => {
    const banners = [
      makeBanner({ id: 'banner-1', redirectUrl: '/category/a' }),
      makeBanner({ id: 'banner-2', redirectUrl: '/category/b' }),
    ];
    const { container } = renderWithProviders(
      createElement(PromoBannerSection, { banners }),
    );

    const realSlides = container.querySelectorAll(
      '.slick-slide:not(.slick-cloned)',
    );
    expect(realSlides.length).toBe(banners.length);
    expect(realSlides[0]?.querySelector('a')?.getAttribute('href')).toBe(
      '/category/a',
    );
    expect(realSlides[1]?.querySelector('a')?.getAttribute('href')).toBe(
      '/category/b',
    );
  });

  it('loads the first banner with high priority and holds the rest until it has loaded', () => {
    const banners = [
      makeBanner({ id: 'banner-1', imgUrl: '/images/banners/a.webp' }),
      makeBanner({ id: 'banner-2', imgUrl: '/images/banners/b.webp' }),
    ];
    const { container } = renderWithProviders(
      createElement(PromoBannerSection, { banners }),
    );

    const images = () => [
      ...container.querySelectorAll('.slick-slide:not(.slick-cloned) img'),
    ];
    const [first, second] = images();
    expect(first.getAttribute('src')).toBe('/media/banner/a.webp');
    expect(first.getAttribute('fetchpriority')).toBe('high');
    expect(second.hasAttribute('src')).toBe(false);

    fireEvent.load(first);

    expect(images()[1].getAttribute('src')).toBe('/media/banner/b.webp');
  });

  it('loads only neighbours after the first banner loads, then reveals the next slide neighbours on change', () => {
    const banners = ['a', 'b', 'c', 'd', 'e'].map((name, index) =>
      makeBanner({
        id: `banner-${index}`,
        imgUrl: `/images/banners/${name}.webp`,
      }),
    );
    const { container } = renderWithProviders(
      createElement(PromoBannerSection, { banners }),
    );

    const images = () => [
      ...container.querySelectorAll('.slick-slide:not(.slick-cloned) img'),
    ];

    expect(images()[0].getAttribute('src')).toBe('/media/banner/a.webp');
    expect(images()[1].hasAttribute('src')).toBe(false);
    expect(images()[2].hasAttribute('src')).toBe(false);
    expect(images()[3].hasAttribute('src')).toBe(false);
    expect(images()[4].hasAttribute('src')).toBe(false);

    fireEvent.load(images()[0]);

    expect(images()[0].getAttribute('src')).toBe('/media/banner/a.webp');
    expect(images()[1].getAttribute('src')).toBe('/media/banner/b.webp');
    expect(images()[2].hasAttribute('src')).toBe(false);
    expect(images()[3].hasAttribute('src')).toBe(false);
    expect(images()[4].getAttribute('src')).toBe('/media/banner/e.webp');

    const dots = container.querySelectorAll('.slick-dots button');
    fireEvent.click(dots[1]);

    expect(images()[2].getAttribute('src')).toBe('/media/banner/c.webp');
    expect(images()[3].hasAttribute('src')).toBe(false);
  });

  it('loads neighbours of the first banner if the first banner errors', () => {
    const banners = ['a', 'b', 'c', 'd', 'e'].map((name, index) =>
      makeBanner({
        id: `banner-${index}`,
        imgUrl: `/images/banners/${name}.webp`,
      }),
    );
    const { container } = renderWithProviders(
      createElement(PromoBannerSection, { banners }),
    );

    const images = () => [
      ...container.querySelectorAll('.slick-slide:not(.slick-cloned) img'),
    ];

    fireEvent.error(images()[0]);

    expect(images()[1].getAttribute('src')).toBe('/media/banner/b.webp');
    expect(images()[2].hasAttribute('src')).toBe(false);
    expect(images()[3].hasAttribute('src')).toBe(false);
    expect(images()[4].getAttribute('src')).toBe('/media/banner/e.webp');
  });

  it('loads target and its neighbours on slide change even before the first banner finishes loading', () => {
    const banners = ['a', 'b', 'c', 'd', 'e'].map((name, index) =>
      makeBanner({
        id: `banner-${index}`,
        imgUrl: `/images/banners/${name}.webp`,
      }),
    );
    const { container } = renderWithProviders(
      createElement(PromoBannerSection, { banners }),
    );

    const images = () => [
      ...container.querySelectorAll('.slick-slide:not(.slick-cloned) img'),
    ];
    const dots = container.querySelectorAll('.slick-dots button');

    fireEvent.click(dots[2]);

    expect(images()[0].getAttribute('src')).toBe('/media/banner/a.webp');
    expect(images()[1].getAttribute('src')).toBe('/media/banner/b.webp');
    expect(images()[2].getAttribute('src')).toBe('/media/banner/c.webp');
    expect(images()[3].getAttribute('src')).toBe('/media/banner/d.webp');
    expect(images()[4].hasAttribute('src')).toBe(false);
  });

  it.each([1, 3])(
    'has one mascot surface with %i banner(s), never on a slide',
    (count) => {
      const banners = Array.from({ length: count }, (_, i) =>
        makeBanner({ id: `banner-${i}` }),
      );
      const { container } = renderWithProviders(
        createElement(PromoBannerSection, { banners }),
      );

      const surfaces = container.querySelectorAll('[data-mascot-surface]');
      expect(surfaces).toHaveLength(1);
      expect(surfaces[0].closest('.slick-slide')).toBeNull();
    },
  );
});
