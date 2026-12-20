import EmptyAdminPage from '@/pages/components/admin/EmptyAdminPage';
import { adminServerSideProps } from '@/pages/components/admin/adminServerSideProps';

export const getServerSideProps = adminServerSideProps();

export default function Page() {
  return <EmptyAdminPage titleKey="adminNavOverview" />;
}
