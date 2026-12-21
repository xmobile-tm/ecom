import AdminLayout from '@/pages/components/admin/AdminLayout';
import { adminServerSideProps } from '@/pages/components/admin/adminServerSideProps';
import PricesBulkTab from '@/pages/admin/prices/bulkUpload/PricesBulkTab';
import { Box } from '@mui/material';

// Open to every admin, like /api/prices/bulk behind it. The product-sheet
// upload (SUPERUSER only) lives at /admin/bulk-edit.
export const getServerSideProps = adminServerSideProps();

export default function PricesBulkUploadPage() {
  return (
    <AdminLayout titleKey="bulkUploadPrices">
      <Box className="flex flex-col gap-4 w-full pb-8">
        <PricesBulkTab />
      </Box>
    </AdminLayout>
  );
}
