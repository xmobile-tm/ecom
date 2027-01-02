import { adminServerSideProps } from '@/pages/components/admin/adminServerSideProps';
import { useEffect, useState } from 'react';

// Static import instead of next/dynamic so PriceSheet's chunk is in the HTML
// and stays available in the offline copy after a deploy.
import PriceSheet from './sheet/PriceSheet';

export const getServerSideProps = adminServerSideProps(false, {
  staffOnly: true,
});

export default function PriceSheetPage() {
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  if (!mounted) return null;
  return <PriceSheet />;
}
