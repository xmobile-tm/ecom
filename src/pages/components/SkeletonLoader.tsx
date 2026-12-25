import { usePlatform } from '@/pages/lib/PlatformContext';
import { cartCheckoutClasses } from '@/styles/classMaps/cart/checkout';
import { cartIndexClasses } from '@/styles/classMaps/cart/index';
import { cartProductCardClasses } from '@/styles/classMaps/cart/productCard';
import { addToCartClasses } from '@/styles/classMaps/components/addToCart';
import { productCardClasses } from '@/styles/classMaps/components/productCard';
import { ordersComponentClasses } from '@/styles/classMaps/orders/components';
import { ordersDetailClasses } from '@/styles/classMaps/orders/detail';
import { ordersIndexClasses } from '@/styles/classMaps/orders/index';
import { detailPageClasses } from '@/styles/classMaps/product/detail';
import { profileClasses } from '@/styles/classMaps/user/profile';
import { fontClassName } from '@/styles/theme';
import { Box, Card, Skeleton, SxProps, Theme, Typography } from '@mui/material';
import { ReactNode } from 'react';

// Every skeleton here is built from the same class maps as the component it
// stands in for, so the two can't drift apart in size. Text is a Skeleton
// inside a Typography carrying the real text's classes: a "text" Skeleton is
// exactly one line of whatever font it inherits, so each bar is as tall as
// the line it replaces.

type Width = number | string;

/** Skeleton bar colour on the navy profile header. */
const onNavy = { bgcolor: 'rgba(255,255,255,0.16)' };

function Line({
  className = '',
  widths,
  gutterBottom,
  sx,
  barSx,
}: {
  className?: string;
  /** One bar per entry, each one line tall. */
  widths: Width[];
  gutterBottom?: boolean;
  sx?: SxProps<Theme>;
  barSx?: SxProps<Theme>;
}) {
  return (
    <Typography
      component="div"
      className={className}
      gutterBottom={gutterBottom}
      sx={sx}
    >
      {widths.map((width, i) => (
        // eslint-disable-next-line react/no-array-index-key
        <Skeleton key={i} animation="wave" width={width} sx={barSx} />
      ))}
    </Typography>
  );
}

/** Fills a `relative` box edge to edge, keeping its corner radius. */
function Fill({ sx }: { sx?: SxProps<Theme> }) {
  return (
    <Skeleton
      variant="rectangular"
      animation="wave"
      sx={{
        position: 'absolute',
        inset: 0,
        width: '100%',
        height: '100%',
        borderRadius: 'inherit',
        ...sx,
      }}
    />
  );
}

function Block({
  width,
  height,
  radius,
  className,
  sx,
}: {
  width?: Width;
  height: number;
  radius: number | string;
  className?: string;
  sx?: SxProps<Theme>;
}) {
  return (
    <Skeleton
      variant="rounded"
      animation="wave"
      width={width}
      height={height}
      className={className}
      sx={{ borderRadius: radius, flexShrink: 0, ...sx }}
    />
  );
}

function repeat(count: number, render: (i: number) => ReactNode) {
  return Array.from({ length: count }, (_, i) => render(i));
}

/** OrderStatusBadge is a small MUI Chip: 24px tall, fully rounded. */
function StatusBadgeSkeleton() {
  return <Block width={92} height={24} radius="16px" />;
}

// --- ProductCard ---
export function ProductCardSkeleton() {
  const platform = usePlatform();
  const c = productCardClasses;
  return (
    <Card className={c.card[platform]} elevation={0} aria-hidden>
      <Box className={c.boxes.main}>
        <Box className={c.boxes.img[platform]}>
          <Fill sx={{ bgcolor: '#ECEBF1' }} />
        </Box>
        <Box className={c.boxes.detail[platform]}>
          <Line className={c.brand[platform]} widths={['35%']} />
          <Line className={c.typo[platform]} widths={['95%', '60%']} />
          {platform === 'web' ? (
            <Box className={c.footerRow}>
              <Line className={`${c.typo2.web} flex-1`} widths={['55%']} />
              {/* the quick-add circle, addToCartClasses.cartButton.button.web */}
              <Skeleton
                variant="circular"
                animation="wave"
                width={40}
                height={40}
                sx={{ flexShrink: 0 }}
              />
            </Box>
          ) : (
            <Line className={c.typo2.mobile} widths={['45%']} />
          )}
        </Box>
      </Box>
    </Card>
  );
}

/**
 * Pass the grid class the real cards render in, so the placeholders take the
 * same columns, gaps and card widths.
 */
export function ProductGridSkeleton({
  count,
  className,
}: {
  count: number;
  className: string;
}) {
  return (
    <Box className={className} aria-busy data-testid="product-grid-skeleton">
      {repeat(count, (i) => (
        <ProductCardSkeleton key={i} />
      ))}
    </Box>
  );
}

// --- ProductDetail ---
export function ProductDetailSkeleton() {
  const platform = usePlatform();
  const d = detailPageClasses;
  const info = (
    <>
      <Line className="text-[13px] mb-2" widths={['30%']} />
      <Line className={d.productName[platform]} widths={['90%', '55%']} />
    </>
  );

  if (platform === 'web') {
    return (
      <Box className={d.boxes.main.web} aria-busy>
        <Box className={d.boxes.images.web}>
          <Box className={d.gallery.mainImage.web}>
            <Fill />
          </Box>
        </Box>
        <Box className={d.boxes.sideInfo.web}>{info}</Box>
        <Box className={d.boxes.buyBox.web}>
          <Line className={d.buyBox.price} widths={['60%']} />
          <Line className={d.buyBox.stockIn} widths={['45%']} />
          <Block height={54} radius="14px" />
        </Box>
      </Box>
    );
  }

  return (
    <Box className={d.boxes.main.mobile} aria-busy>
      <Box className={d.topRow.mobile}>
        <Box className={d.floatingButton.mobile} />
        <Box className={d.floatingButton.mobile} />
      </Box>
      <Box className={d.boxes.images.mobile}>
        <Box className={d.gallery.mainImage.mobile}>
          <Fill />
        </Box>
      </Box>
      <Box className={d.boxes.sideInfo.mobile}>
        <Box className={`${d.boxes.info.mobile} items-stretch`}>{info}</Box>
      </Box>
    </Box>
  );
}

// --- Cart ---
export function CartItemSkeleton() {
  const platform = usePlatform();
  const c = cartProductCardClasses;
  const a = addToCartClasses;
  return (
    <Box aria-hidden>
      <Card className={c.card[platform]} elevation={0}>
        <Box className={c.boxes.main[platform]}>
          <Box className={`${c.boxes.img[platform]} relative overflow-hidden`}>
            <Fill sx={{ bgcolor: '#ECEBF1' }} />
          </Box>
          <Box className={c.info[platform]}>
            <Box className={c.det2[platform]}>
              <Box className={c.boxes.detail[platform]}>
                <Line
                  className={`${c.categoryName[platform]} self-stretch`}
                  widths={['30%']}
                />
                <Line
                  className={`${c.typo[platform]} self-stretch`}
                  widths={['80%']}
                  gutterBottom
                />
                {/* VariantBadge: 12px text */}
                <Line
                  className="self-stretch"
                  sx={{ fontSize: 12 }}
                  widths={['45%']}
                />
              </Box>
              <Line className={c.typo2[platform]} widths={['35%']} />
            </Box>
            {/* AddToCart cartAction="delete" */}
            <Box className={a.circIcon.box[platform]}>
              <Box className={a.price[platform]}>
                <Line className={a.priceText[platform]} widths={[84]} />
              </Box>
              {platform === 'web' ? (
                // 36 + 44 + 36 cells, 38px tall, 1px border
                <Block width={118} height={40} radius="10px" />
              ) : (
                // the pill: two 29px icon buttons around a 28px input
                <Block width={122} height={39} radius="999px" />
              )}
              <Box className={a.deleteButton.box[platform]}>
                {platform === 'web' ? (
                  <Block width={72} height={15} radius="6px" />
                ) : (
                  <Skeleton
                    variant="circular"
                    animation="wave"
                    width={22}
                    height={22}
                  />
                )}
              </Box>
            </Box>
          </Box>
        </Box>
      </Card>
    </Box>
  );
}

function CheckoutSummarySkeleton() {
  const k = cartCheckoutClasses;
  return (
    <Box className={k.summaryBox.web}>
      <Line className={k.web.title} widths={['45%']} />
      <Box className={k.web.rows}>
        {repeat(2, (i) => (
          <Box key={i} className={k.web.row}>
            <Line className={k.web.rowLabel} widths={[90]} />
            <Line className={k.web.rowValue} widths={[70]} />
          </Box>
        ))}
      </Box>
      <Box className={k.subtotalRow.web}>
        <Line className={k.subtotalLabel.web} widths={[60]} />
        <Line className={k.subtotalValue.web} widths={[110]} />
      </Box>
      <Block height={54} radius="14px" className="mt-4" />
      <Box className={k.web.note}>
        <Block width={170} height={12} radius="6px" />
      </Box>
    </Box>
  );
}

/**
 * Mobile: render inside `cartIndexClasses.prodCart` (the items' padded column).
 * Web: render where the title row and the items/summary grid go.
 */
export function CartPageSkeleton({ count = 3 }: { count?: number }) {
  const platform = usePlatform();
  const items = repeat(count, (i) => <CartItemSkeleton key={i} />);

  if (platform === 'web') {
    return (
      <Box aria-busy>
        <Box className={cartIndexClasses.web.titleRow}>
          <Line className={cartIndexClasses.web.title} widths={[150]} />
          <Line className={cartIndexClasses.cartClearBtn} widths={[56]} />
        </Box>
        <Box className={cartIndexClasses.web.grid}>
          <Box className={cartIndexClasses.web.itemsCol}>{items}</Box>
          <Box className={cartIndexClasses.web.summaryCol}>
            <CheckoutSummarySkeleton />
          </Box>
        </Box>
      </Box>
    );
  }

  return (
    <Box className="flex flex-col" aria-busy>
      <Box className={cartIndexClasses.cartHeader.mobile}>
        <Line className={cartIndexClasses.yourCartTypo.mobile} widths={[120]} />
        <Line className={cartIndexClasses.cartClearBtn} widths={[56]} />
      </Box>
      {items}
    </Box>
  );
}

// --- Orders list ---
function OrderCardSkeleton() {
  const o = ordersComponentClasses;
  return (
    <Box className={`${o.orderCard.mobile} !cursor-default`} aria-hidden>
      <Box className={o.orderCardHeader.mobile}>
        <Line className={o.orderCardNumber.mobile} widths={[84]} />
        <StatusBadgeSkeleton />
      </Box>
      <Line className={o.orderCardName.mobile} widths={['60%']} />
      <Line className={o.orderCardAddress.mobile} widths={['85%']} />
      <Box className={o.orderCardFooter.mobile}>
        <Line className={o.orderCardDate.mobile} widths={[110]} />
        <Line className={o.orderCardPrice.mobile} widths={[100]} />
      </Box>
    </Box>
  );
}

function OrderWebCardSkeleton() {
  const w = ordersComponentClasses.webCard;
  return (
    <Box className={`${w.card} !cursor-default`} aria-hidden>
      <Box className={w.head}>
        <Line className={w.meta} widths={[230]} />
        <StatusBadgeSkeleton />
      </Box>
      <Box className={w.foot}>
        <Box className={w.thumbs}>
          {repeat(3, (i) => (
            <Box key={i} className={w.thumb} />
          ))}
          <Line className={w.total} widths={[96]} />
        </Box>
        <Block width={150} height={42} radius="11px" />
      </Box>
    </Box>
  );
}

export function OrderListSkeleton({ count = 5 }: { count?: number }) {
  const platform = usePlatform();
  if (platform === 'web') {
    return (
      <Box className={ordersIndexClasses.web.list} aria-busy>
        {repeat(count, (i) => (
          <OrderWebCardSkeleton key={i} />
        ))}
      </Box>
    );
  }
  return (
    <Box aria-busy>
      {repeat(count, (i) => (
        <OrderCardSkeleton key={i} />
      ))}
    </Box>
  );
}

// --- Order detail ---
/**
 * Mobile: render under the page's own header. Web: render inside
 * `ordersDetailClasses.web.col`, beside the account nav.
 */
export function OrderDetailSkeleton() {
  const platform = usePlatform();
  const d = ordersDetailClasses;

  if (platform === 'web') {
    const w = d.web;
    return (
      <Box aria-busy>
        <Box className={w.headRow}>
          <Box className="min-w-0 flex-1">
            <Line className={w.title} widths={[220]} />
            <Line className={w.orderNumber} widths={[200]} />
          </Box>
          <StatusBadgeSkeleton />
        </Box>
        <Box className={w.body}>
          <Box className={w.card}>
            <Line className={w.eyebrow} widths={[150]} />
            {repeat(2, (i) => (
              <Box key={i} className={w.itemRow}>
                <Box className={w.thumb} />
                <Box className={w.itemBody}>
                  <Line className={w.itemName} widths={['70%']} />
                  <Box className={w.itemMeta}>
                    <Line sx={{ fontSize: 12 }} widths={[110]} />
                  </Box>
                </Box>
                <Line className={w.itemPrice} widths={[90]} />
              </Box>
            ))}
            <Box className={w.totals}>
              <Box className={w.totalsRow}>
                <Line sx={{ fontSize: 13 }} widths={[80]} />
                <Line sx={{ fontSize: 13 }} widths={[90]} />
              </Box>
              <Box className={w.grandRow}>
                <Line className={w.grandLabel} widths={[110]} />
                <Line className={w.grandValue} widths={[130]} />
              </Box>
            </Box>
          </Box>
          <Box className={w.sideCol}>
            {repeat(2, (i) => (
              <Box key={i} className={w.card}>
                <Box className={w.sideHead}>
                  <Block width={20} height={20} radius="6px" />
                  <Line className={w.sideTitle} widths={[90]} />
                </Box>
                <Line className={w.sideText} widths={['80%', '65%', '50%']} />
              </Box>
            ))}
          </Box>
        </Box>
      </Box>
    );
  }

  const icon = <Block width={18} height={18} radius="6px" sx={{ mt: '2px' }} />;
  return (
    <Box className={d.content.mobile} aria-busy>
      <Box className={d.card.mobile}>
        <Box className={d.statusRow.mobile}>
          <StatusBadgeSkeleton />
          <Line className={d.statusDate.mobile} widths={[110]} />
        </Box>
      </Box>
      <Box className={d.card.mobile}>
        <Line className={d.cardLabel.mobile} widths={['40%']} />
        {repeat(2, (i) => (
          <Box key={i} className={d.itemRow.mobile}>
            <Box className="flex-1">
              <Line className={d.itemName.mobile} widths={['75%']} />
              <Box className={d.itemMeta.mobile}>
                <Line sx={{ fontSize: 12 }} widths={[90]} />
              </Box>
            </Box>
            <Line className={d.itemPrice.mobile} widths={[80]} />
          </Box>
        ))}
      </Box>
      <Box className={d.card.mobile}>
        <Box className={d.totalRow.mobile}>
          <Line className={d.totalLabel.mobile} widths={[100]} />
          <Line className={d.totalValue.mobile} widths={[120]} />
        </Box>
      </Box>
      <Box className={d.card.mobile}>
        <Box className={d.infoRow.mobile}>
          {icon}
          <Box className="flex-1">
            <Line className={d.infoTitle.mobile} widths={['45%']} />
            <Line
              className={d.infoText.mobile}
              widths={['85%', '55%', '40%']}
            />
          </Box>
        </Box>
        <Box className={d.infoRow.mobile}>
          {icon}
          <Box className="flex-1">
            <Line className={d.infoTitle.mobile} widths={['50%']} />
            <Line className={d.infoText.mobile} widths={['30%']} />
          </Box>
        </Box>
      </Box>
    </Box>
  );
}

// --- Profile ---
function MenuCardSkeleton({
  rows,
  variant,
}: {
  rows: number;
  variant: 'mobile' | 'web';
}) {
  const p = profileClasses;
  if (variant === 'web') {
    return (
      <Box className={p.web.card}>
        {repeat(rows, (i) => (
          <Box key={i} className={p.web.row}>
            <Block width={19} height={19} radius="6px" />
            <Line className="flex-1" sx={{ fontSize: 14 }} widths={['35%']} />
          </Box>
        ))}
      </Box>
    );
  }
  return (
    <Box className={p.card}>
      {repeat(rows, (i) => (
        <Box key={i} className={`${p.row} ${i < rows - 1 ? p.rowBorder : ''}`}>
          <Box className={p.rowIcon.primary} />
          <Line className={p.rowLabel} widths={['45%']} />
        </Box>
      ))}
    </Box>
  );
}

/**
 * The signed-in layout: the profile only waits when a session cookie exists.
 * Mobile renders the whole page under Layout. Web renders the cards inside
 * `profileClasses.web.col`, after the title.
 */
export function ProfileSkeleton({ title }: { title: string }) {
  const platform = usePlatform();
  const p = profileClasses;

  if (platform === 'web') {
    return (
      <Box aria-busy>
        <MenuCardSkeleton rows={3} variant="web" />
        <Block width={170} height={46} radius="12px" />
      </Box>
    );
  }

  return (
    <Box className={p.page.mobile} aria-busy>
      <Box className={p.header.mobile}>
        <Typography className={`${p.headerTitle} ${fontClassName.className}`}>
          {title}
        </Typography>
        <Box className={p.avatarRow}>
          <Box className={p.avatar} />
          <Box className="flex-1">
            <Line className={p.name} widths={['55%']} barSx={onNavy} />
            <Line className={p.contact} widths={['40%']} barSx={onNavy} />
          </Box>
        </Box>
      </Box>
      <Box className={p.content.mobile}>
        <MenuCardSkeleton rows={4} variant="mobile" />
        <MenuCardSkeleton rows={2} variant="mobile" />
        {/* profileClasses.logout, then profileClasses.deleteBtn */}
        <Block height={52} radius="15px" className="mb-2" />
        <Block height={46} radius="12px" />
      </Box>
    </Box>
  );
}
