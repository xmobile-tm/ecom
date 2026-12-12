import ProductCard from '@/pages/components/ProductCard';
import { ProductGridSkeleton } from '@/pages/components/SkeletonLoader';
import { ProductFeedRequest } from '@/pages/lib/apis';
import { useEndlessFeed } from '@/pages/lib/hooks/useEndlessFeed';
import { useLoadMoreSentinel } from '@/pages/lib/hooks/useLoadMoreSentinel';
import { ExtendedProduct } from '@/pages/lib/types';
import { endlessFeedClasses } from '@/styles/classMaps/components/endlessFeed';
import { fontClassName } from '@/styles/theme';
import { Box, ButtonBase, Typography } from '@mui/material';
import { useTranslations } from 'next-intl';
import { memo, useEffect, useRef, useState } from 'react';

/** Cards per rendered chunk: one feed page, an even count for 2 columns. */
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
}: {
  products: ExtendedProduct[];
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
        <Box className={endlessFeedClasses.grid}>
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
}

/**
 * The endless "You might also like" feed under a list or a product
 * (issue #533). Mobile only: the callers render it on the mobile layout.
 */
export default function EndlessFeed({
  request,
  endOfResultsText,
  hideWhenEmpty = false,
  restoreScroll = false,
}: EndlessFeedProps) {
  const t = useTranslations();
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
  const empty = feed.products.length === 0;
  if (hideWhenEmpty && feed.done && empty) return null;

  const chunks: ExtendedProduct[][] = [];
  for (let i = 0; i < feed.products.length; i += FEED_CHUNK_SIZE) {
    chunks.push(feed.products.slice(i, i + FEED_CHUNK_SIZE));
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
            className={`${fontClassName.className} ${endlessFeedClasses.endOfResultsText}`}
          >
            {endOfResultsText}
          </Typography>
          <span className={endlessFeedClasses.endOfResultsLine} />
        </Box>
      )}
      {!empty && (
        <Box className={endlessFeedClasses.head}>
          <Typography
            component="h2"
            className={`${fontClassName.className} ${endlessFeedClasses.title}`}
          >
            {t('youMightAlsoLike')}
          </Typography>
        </Box>
      )}
      <Box className={endlessFeedClasses.chunks}>
        {chunks.map((chunk) => (
          <FeedChunk key={chunk[0].id} products={chunk} />
        ))}
        {/* Inside the chunk column, so its gap spaces this like one more chunk */}
        {feed.isLoading && (
          <ProductGridSkeleton
            count={empty ? 4 : 2}
            className={endlessFeedClasses.grid}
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
