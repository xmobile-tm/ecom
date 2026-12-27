import ProductCard from '@/pages/components/ProductCard';
import { ProductGridSkeleton } from '@/pages/components/SkeletonLoader';
import { ProductFeedRequest } from '@/pages/lib/apis';
import { useEndlessFeed } from '@/pages/lib/hooks/useEndlessFeed';
import { useGridColumns } from '@/pages/lib/hooks/useGridColumns';
import { useLoadMoreSentinel } from '@/pages/lib/hooks/useLoadMoreSentinel';
import { usePlatform, usePlatformSettled } from '@/pages/lib/PlatformContext';
import { ExtendedProduct } from '@/pages/lib/types';
import { endlessFeedClasses } from '@/styles/classMaps/components/endlessFeed';
import { fontClassName } from '@/styles/theme';
import { Box, ButtonBase, Typography } from '@mui/material';
import { useTranslations } from 'next-intl';
import { memo, useEffect, useRef, useState } from 'react';

/**
 * Cards per rendered chunk: one feed page. Rounded up to whole rows, since
 * each chunk is a grid of its own and would otherwise end on a gap.
 */
export const FEED_CHUNK_SIZE = 20;
/**
 * A chunk this far outside the viewport is swapped for an empty box of its
 * height, so a long session doesn't keep thousands of cards in the page. Its
 * products stay in memory, so scrolling back renders them again without a
 * request.
 */
export const FEED_KEEP_MARGIN = '2500px 0px';

const FeedChunk = memo(function FeedChunk({
  products,
  gridClassName,
}: {
  products: ExtendedProduct[];
  gridClassName: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [collapsedHeight, setCollapsedHeight] = useState<number | null>(null);

  useEffect(() => {
    const node = ref.current;
    if (!node || typeof IntersectionObserver === 'undefined') {
      return undefined;
    }
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setCollapsedHeight(null);
        } else {
          const { height } = node.getBoundingClientRect();
          // Measured while the cards are still there; a collapsed box keeps
          // the height it was given.
          setCollapsedHeight((prev) => prev ?? (height > 0 ? height : null));
        }
      },
      { rootMargin: FEED_KEEP_MARGIN },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  return (
    <div
      ref={ref}
      data-testid="feed-chunk"
      data-collapsed={collapsedHeight != null ? 'true' : undefined}
      style={collapsedHeight != null ? { height: collapsedHeight } : undefined}
    >
      {collapsedHeight == null && (
        <Box className={gridClassName}>
          {products.map((product) => (
            <ProductCard
              key={product.id}
              product={product}
              cartProps={{ cartAction: 'add' }}
              source="feed"
            />
          ))}
        </Box>
      )}
    </div>
  );
});

/** The end of the catalog: everything has been shown. */
export function FeedEndCard() {
  const t = useTranslations();
  return (
    <Box className={endlessFeedClasses.endCard} data-testid="feed-end">
      <Typography
        className={`${fontClassName.className} ${endlessFeedClasses.endTitle}`}
      >
        {t('feedSeenEverything')}
      </Typography>
      <ButtonBase
        disableRipple
        onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
        className={`${fontClassName.className} ${endlessFeedClasses.button}`}
      >
        {t('backToTop')}
      </ButtonBase>
    </Box>
  );
}

interface EndlessFeedProps {
  /** null: the list above hasn't ended yet, so the feed waits. */
  request: ProductFeedRequest | null;
  /**
   * Shown as the line where the list above ends ("That's all that matched"),
   * so the visitor can tell its results from the suggestions after them.
   */
  endOfResultsText?: string;
  /** Leave the whole section out if nothing is left to suggest. */
  hideWhenEmpty?: boolean;
  /** See useEndlessFeed. */
  restoreScroll?: boolean;
  /** The grid of the list above, so the feed's cards line up with its own. */
  gridClassName?: string;
}

/**
 * The endless "You might also like" feed under a list or a product
 * (issue #533).
 */
export default function EndlessFeed({
  request: wantedRequest,
  endOfResultsText,
  hideWhenEmpty = false,
  restoreScroll = false,
  gridClassName,
}: EndlessFeedProps) {
  const t = useTranslations();
  const platform = usePlatform();
  const grid = gridClassName ?? endlessFeedClasses.grid[platform];
  // A desktop starts out on the mobile layout; that one's feed must not load.
  const request = usePlatformSettled() ? wantedRequest : null;
  const { columns, probeRef } = useGridColumns(2);
  const feed = useEndlessFeed(request, { restoreScroll });
  const sentinelRef = useRef<HTMLDivElement>(null);

  useLoadMoreSentinel({
    sentinelRef,
    pausedRef: feed.pausedRef,
    loadMore: feed.loadMore,
    enabled: request != null && !feed.done,
    // Start well before the end: connections are slow.
    rootMargin: '800px 0px',
  });

  if (request == null) return null;
  // A page of 20 rarely fills 3, 6 or 7 columns: the cards of an unfinished
  // last row wait for the next page, so the feed never shows a gap mid-way.
  const shown = feed.done
    ? feed.products
    : feed.products.slice(
        0,
        feed.products.length - (feed.products.length % columns),
      );
  const empty = shown.length === 0;
  if (hideWhenEmpty && feed.done && empty) return null;

  const chunkSize = Math.ceil(FEED_CHUNK_SIZE / columns) * columns;
  const chunks: ExtendedProduct[][] = [];
  for (let i = 0; i < shown.length; i += chunkSize) {
    chunks.push(shown.slice(i, i + chunkSize));
  }

  return (
    <Box
      component="section"
      className={endlessFeedClasses.root}
      data-testid="endless-feed"
    >
      {endOfResultsText && (
        <Box
          className={endlessFeedClasses.endOfResults}
          data-testid="feed-end-of-results"
        >
          <span className={endlessFeedClasses.endOfResultsLine} />
          <Typography
            className={`${fontClassName.className} ${endlessFeedClasses.endOfResultsText[platform]}`}
          >
            {endOfResultsText}
          </Typography>
          <span className={endlessFeedClasses.endOfResultsLine} />
        </Box>
      )}
      {!empty && (
        <Box className={endlessFeedClasses.head[platform]}>
          <Typography
            component="h2"
            className={`${fontClassName.className} ${endlessFeedClasses.title[platform]}`}
          >
            {t('youMightAlsoLike')}
          </Typography>
        </Box>
      )}
      <div key={platform} ref={probeRef} className={grid} aria-hidden />
      <Box className={endlessFeedClasses.chunks[platform]}>
        {/* A new column count makes new chunks: their saved heights are off */}
        {chunks.map((chunk) => (
          <FeedChunk
            key={`${columns}-${chunk[0].id}`}
            products={chunk}
            gridClassName={grid}
          />
        ))}
        {/* Inside the chunk column, so its gap spaces this like one more chunk */}
        {feed.isLoading && (
          <ProductGridSkeleton
            count={empty ? columns * 2 : columns}
            className={grid}
          />
        )}
      </Box>
      {feed.failed && !feed.isLoading && (
        <Box className={endlessFeedClasses.status} data-testid="feed-error">
          <Typography
            className={`${fontClassName.className} ${endlessFeedClasses.statusText}`}
          >
            {t('searchLoadError')}
          </Typography>
          <ButtonBase
            disableRipple
            onClick={feed.retry}
            className={`${fontClassName.className} ${endlessFeedClasses.button}`}
          >
            {t('tryAgain')}
          </ButtonBase>
        </Box>
      )}
      {!feed.done && <div ref={sentinelRef} data-testid="feed-sentinel" />}
      {feed.done && <FeedEndCard />}
    </Box>
  );
}
