import EmptyAdminPage from '@/pages/components/admin/EmptyAdminPage';
import { adminServerSideProps } from '@/pages/components/admin/adminServerSideProps';

export const getServerSideProps = adminServerSideProps(true);

export default function Page() {
  return <EmptyAdminPage titleKey="procurement" />;
}
