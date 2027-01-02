// @vitest-environment jsdom

import PromoBannerSection from '@/pages/components/PromoBannerSection';
import { PRODUCT_IMAGE_FALLBACK } from '@/pages/lib/mediaUrls';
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

  it('renders a mobile <source> inside <picture> for loaded slides with mobileImgUrl and omits it until a slide loads', () => {
    const banners = [
      makeBanner({
        id: 'banner-0',
        imgUrl: '/images/banners/a.webp',
        mobileImgUrl: '/images/banners/a-mobile.webp',
      }),
      makeBanner({
        id: 'banner-1',
        imgUrl: '/images/banners/b.webp',
        mobileImgUrl: '/images/banners/b-mobile.webp',
      }),
      makeBanner({
        id: 'banner-2',
        imgUrl: '/images/banners/c.webp',
        mobileImgUrl: '/images/banners/c-mobile.webp',
      }),
    ];
    const { container } = renderWithProviders(
      createElement(PromoBannerSection, { banners }),
    );

    const realSlides = () => [
      ...container.querySelectorAll('.slick-slide:not(.slick-cloned)'),
    ];

    const firstPicture = realSlides()[0].querySelector('picture');
    expect(firstPicture).not.toBeNull();
    expect(firstPicture?.className).toBe('contents');
    const firstSource = firstPicture?.querySelector('source');
    expect(firstSource?.getAttribute('media')).toBe('(max-width: 599.95px)');
    expect(firstSource?.getAttribute('srcset')).toBe(
      '/media/banner/a-mobile.webp',
    );
    const firstImg = firstPicture?.querySelector('img');
    expect(firstImg?.getAttribute('fetchpriority')).toBe('high');

    // Slide 1 is not loaded yet: picture is mounted, but neither source nor img src.
    const secondSlide = realSlides()[1];
    expect(secondSlide.querySelector('picture')).not.toBeNull();
    expect(secondSlide.querySelector('source')).toBeNull();
    const secondImgBefore = secondSlide.querySelector('img');
    expect(secondImgBefore?.hasAttribute('src')).toBe(false);

    fireEvent.load(firstImg as HTMLImageElement);

    // Moving from unloaded to loaded adds <source> without remounting <img>.
    const secondImgAfter = realSlides()[1].querySelector('img');
    expect(secondImgAfter).toBe(secondImgBefore);
    expect(secondImgAfter?.getAttribute('src')).toBe('/media/banner/b.webp');
    const secondSource = realSlides()[1].querySelector('source');
    expect(secondSource?.getAttribute('media')).toBe('(max-width: 599.95px)');
    expect(secondSource?.getAttribute('srcset')).toBe(
      '/media/banner/b-mobile.webp',
    );
  });

  it('does not render <picture> or <source> when mobileImgUrl is absent', () => {
    const { container } = renderWithProviders(
      createElement(PromoBannerSection, {
        banners: [
          makeBanner({
            id: 'banner-0',
            imgUrl: '/images/banners/a.webp',
            mobileImgUrl: null,
          }),
        ],
      }),
    );

    expect(container.querySelector('picture')).toBeNull();
    expect(container.querySelector('source')).toBeNull();
    expect(container.querySelector('img')?.getAttribute('src')).toBe(
      '/media/banner/a.webp',
    );
  });

  it('drops <source> and switches to the fallback image after an error without looping', () => {
    const banners = [
      makeBanner({
        id: 'banner-0',
        imgUrl: '/images/banners/a.webp',
        mobileImgUrl: '/images/banners/a-mobile.webp',
      }),
      makeBanner({
        id: 'banner-1',
        imgUrl: '/images/banners/b.webp',
        mobileImgUrl: '/images/banners/b-mobile.webp',
      }),
    ];
    const { container } = renderWithProviders(
      createElement(PromoBannerSection, { banners }),
    );

    const realSlides = () => [
      ...container.querySelectorAll('.slick-slide:not(.slick-cloned)'),
    ];
    const firstImg = realSlides()[0].querySelector('img')!;

    expect(realSlides()[0].querySelector('source')).not.toBeNull();

    fireEvent.error(firstImg);

    expect(realSlides()[0].querySelector('source')).toBeNull();
    expect(realSlides()[0].querySelector('img')?.getAttribute('src')).toBe(
      PRODUCT_IMAGE_FALLBACK,
    );
    // First slide failing still reveals its neighbour.
    expect(realSlides()[1].querySelector('img')?.getAttribute('src')).toBe(
      '/media/banner/b.webp',
    );

    // Firing error again on the fallback must stay stable.
    fireEvent.error(realSlides()[0].querySelector('img')!);
    expect(realSlides()[0].querySelector('source')).toBeNull();
    expect(realSlides()[0].querySelector('img')?.getAttribute('src')).toBe(
      PRODUCT_IMAGE_FALLBACK,
    );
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
