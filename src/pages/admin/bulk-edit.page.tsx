import AdminLayout from '@/pages/components/admin/AdminLayout';
import { adminServerSideProps } from '@/pages/components/admin/adminServerSideProps';
import ProductsBulkTab from '@/pages/product/bulk-edit/ProductsBulkTab';
import { Box } from '@mui/material';

// Rewrites the whole catalog, so SUPERUSER only (like /api/product/bulk).
// The price upload lives under /admin/prices.
export const getServerSideProps = adminServerSideProps(true);

export default function BulkEditPage() {
  return (
    <AdminLayout titleKey="adminNavBulkEdit">
      <Box className="flex flex-col gap-4 w-full pb-8">
        <ProductsBulkTab />
      </Box>
    </AdminLayout>
  );
}
