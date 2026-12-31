import { usePlatform } from '@/pages/lib/PlatformContext';
import { StorefrontBanner } from '@/pages/lib/types';
import {
  getBannerMediaUrl,
  PRODUCT_IMAGE_FALLBACK,
} from '@/pages/lib/mediaUrls';
import { bannerClasses } from '@/styles/classMaps/components/banner';
import { Box } from '@mui/material';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import Slider from 'react-slick';
import 'slick-carousel/slick/slick-theme.css';
import 'slick-carousel/slick/slick.css';

interface PromoBannerSectionProps {
  banners: StorefrontBanner[];
  /** 'hero' drops the section's own bottom margin — the web home grid spaces it. */
  variant?: 'default' | 'hero';
}

// react-slick can report out-of-range indexes while wrapping in infinite mode.
function normalizeIndex(index: number, count: number): number {
  return ((index % count) + count) % count;
}

export default function PromoBannerSection({
  banners,
  variant = 'default',
}: PromoBannerSectionProps) {
  const platform = usePlatform();
  // Load only the first slide immediately, then its neighbours and slides
  // around each target so a slow link doesn't download off-screen banners.
  const [loadedIndexes, setLoadedIndexes] = useState<Set<number>>(
    () => new Set([0]),
  );
  // Track failed slides in state so we can drop <source> alongside swapping
  // to the fallback — a <source> element overrides img.src.
  const [failedIndexes, setFailedIndexes] = useState<Set<number>>(
    () => new Set(),
  );
  const firstImageRef = useRef<HTMLImageElement>(null);
  const count = banners?.length ?? 0;

  const revealAround = (center: number) => {
    if (count === 0) return;
    const target = normalizeIndex(center, count);
    const candidates = [
      target,
      normalizeIndex(target - 1, count),
      normalizeIndex(target + 1, count),
    ];
    setLoadedIndexes((prev) => {
      if (candidates.every((idx) => prev.has(idx))) return prev;
      const next = new Set(prev);
      candidates.forEach((idx) => next.add(idx));
      return next;
    });
  };

  const markFailed = (index: number) => {
    setFailedIndexes((prev) => {
      if (prev.has(index)) return prev;
      const next = new Set(prev);
      next.add(index);
      return next;
    });
  };

  useEffect(() => {
    // A cached or fast first banner can finish before hydration attaches onLoad.
    if (firstImageRef.current?.complete) revealAround(0);
  }, []);

  if (!banners || banners.length === 0) return null;

  const multiple = banners.length > 1;
  const settings = {
    dots: multiple,
    arrows: false,
    infinite: multiple,
    autoplay: multiple,
    autoplaySpeed: 5000,
    speed: 800,
    slidesToShow: 1,
    slidesToScroll: 1,
    pauseOnHover: true,
    beforeChange: (_current: number, next: number) => {
      revealAround(next);
    },
  };

  const renderSlide = (banner: StorefrontBanner, index: number) => {
    const src = getBannerMediaUrl(banner.imgUrl) ?? PRODUCT_IMAGE_FALLBACK;
    const mobileSrc = getBannerMediaUrl(banner.mobileImgUrl);
    const isFirst = index === 0;
    const canLoad = loadedIndexes.has(index);
    const failed = failedIndexes.has(index);

    let imgSrc: string | undefined;
    if (failed) {
      imgSrc = PRODUCT_IMAGE_FALLBACK;
    } else if (canLoad) {
      imgSrc = src;
    }

    const image = (
      <img
        key="img"
        ref={isFirst ? firstImageRef : undefined}
        src={imgSrc}
        alt=""
        className={bannerClasses.image}
        // Lowercase: React 18 doesn't know the camelCase fetchPriority prop.
        {...(isFirst ? { fetchpriority: 'high' } : {})}
        onLoad={isFirst ? () => revealAround(0) : undefined}
        onError={
          failed
            ? undefined
            : () => {
                if (isFirst) revealAround(0);
                markFailed(index);
              }
        }
      />
    );

    // Keep <picture> mounted whenever mobileImgUrl exists so toggling <source>
    // does not remount the <img> element.
    const media = mobileSrc ? (
      <picture className="contents">
        {canLoad && !failed && (
          <source
            key="mobile"
            media="(max-width: 599.95px)"
            srcSet={mobileSrc}
          />
        )}
        {image}
      </picture>
    ) : (
      image
    );

    if (banner.redirectUrl) {
      return (
        <Link
          key={banner.id}
          href={banner.redirectUrl}
          className={bannerClasses.slide[platform]}
        >
          {media}
        </Link>
      );
    }
    return (
      <Box key={banner.id} className={bannerClasses.slide[platform]}>
        {media}
      </Box>
    );
  };

  return (
    <Box
      className={
        variant === 'hero'
          ? bannerClasses.heroSection
          : bannerClasses.section[platform]
      }
    >
      {/* As wide as the picture, unlike the padded section around it. */}
      <div data-mascot-surface>
        {multiple ? (
          <Slider {...settings} className={bannerClasses.slider}>
            {banners.map(renderSlide)}
          </Slider>
        ) : (
          renderSlide(banners[0], 0)
        )}
      </div>
    </Box>
  );
}
