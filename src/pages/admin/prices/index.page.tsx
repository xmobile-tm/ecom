import { findDefaultRate } from '@/lib/dollarRates';
import AdminLayout from '@/pages/components/admin/AdminLayout';
import { adminServerSideProps } from '@/pages/components/admin/adminServerSideProps';
import { adminNav } from '@/pages/components/admin/adminNav';
import { useFetchWithCreds } from '@/pages/lib/fetch';
import { useStalePrices } from '@/pages/lib/StalePricesContext';
import { useUserContext } from '@/pages/lib/UserContext';
import { hairline, muted } from '@/styles/theme';
import { Box, Typography } from '@mui/material';
import { DollarRate } from '@prisma/client';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useEffect, useState } from 'react';

export const getServerSideProps = adminServerSideProps();

const cardSx = {
  p: 2.5,
  backgroundColor: '#fff',
  border: `1px solid ${hairline}`,
  borderRadius: 3,
};

// The four price tools, taken from the side menu so the two never drift apart.
const tools =
  adminNav
    .flatMap((group) => group.items)
    .find((item) => item.href === '/admin/prices')?.children ?? [];

export default function PricesHubPage() {
  const t = useTranslations();
  const { accessToken } = useUserContext();
  const fetchWithCreds = useFetchWithCreds();
  const { staleByProductId } = useStalePrices();
  const [rate, setRate] = useState<DollarRate | null>(null);

  useEffect(() => {
    if (!accessToken) return;
    (async () => {
      try {
        const response = await fetchWithCreds<DollarRate[]>({
          accessToken,
          path: '/api/prices/rate',
          method: 'GET',
        });
        if (response.success && response.data != null) {
          setRate(
            findDefaultRate(
              response.data.filter((r) => String(r.currency) === 'TMT'),
            ),
          );
        }
      } catch (error) {
        console.error(error);
      }
    })();
    // The token rotates on every authenticated response; one read is enough.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [Boolean(accessToken)]);

  const stale = Object.values(staleByProductId);
  const redCount = stale.filter((p) => p.tier === 'red').length;
  const orangeCount = stale.length - redCount;

  return (
    <AdminLayout titleKey="prices">
      <Box className="flex flex-col gap-4 w-full pb-8">
        <Box className="grid gap-4 grid-cols-1 md:grid-cols-2">
          <Box sx={cardSx} data-testid="prices-rate-card">
            <Typography sx={{ color: muted, fontSize: 13 }}>
              {t('rate')}
            </Typography>
            <Typography sx={{ fontSize: 28, fontWeight: 700 }}>
              {rate ? `1 USD = ${rate.rate} TMT` : '-'}
            </Typography>
          </Box>

          <Box sx={cardSx} data-testid="prices-stale-card">
            <Typography sx={{ color: muted, fontSize: 13 }}>
              {t('stalePricesAttention')}
            </Typography>
            {stale.length === 0 ? (
              <Typography sx={{ fontSize: 16, fontWeight: 600, mt: 0.5 }}>
                {t('adminPricesAllFresh')}
              </Typography>
            ) : (
              <Box className="flex flex-col gap-1" sx={{ mt: 0.5 }}>
                <Typography sx={{ fontSize: 15 }}>
                  <b data-testid="stale-red-count">{redCount}</b>{' '}
                  {t('staleRedHint')}
                </Typography>
                <Typography sx={{ fontSize: 15 }}>
                  <b data-testid="stale-orange-count">{orangeCount}</b>{' '}
                  {t('staleOrangeHint')}
                </Typography>
              </Box>
            )}
          </Box>
        </Box>

        <Box className="grid gap-4 grid-cols-1 sm:grid-cols-2">
          {tools.map((tool) => (
            <Box
              key={tool.href}
              component={Link}
              href={tool.href}
              sx={{
                ...cardSx,
                textDecoration: 'none',
                color: 'inherit',
                fontWeight: 600,
                fontSize: 16,
                '&:hover': { borderColor: 'rgba(32,22,110,0.4)' },
              }}
            >
              {t(tool.labelKey)}
            </Box>
          ))}
        </Box>
      </Box>
    </AdminLayout>
  );
}
