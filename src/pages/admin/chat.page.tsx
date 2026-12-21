import AdminChatPanel from '@/pages/components/admin/AdminChatPanel';
import AdminLayout from '@/pages/components/admin/AdminLayout';
import { adminServerSideProps } from '@/pages/components/admin/adminServerSideProps';

export const getServerSideProps = adminServerSideProps();

export default function Page() {
  return (
    <AdminLayout titleKey="adminNavChat">
      <AdminChatPanel />
    </AdminLayout>
  );
}
