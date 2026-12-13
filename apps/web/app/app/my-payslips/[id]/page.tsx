'use client';

import { useParams } from 'next/navigation';
import { PayslipPage } from '@/components/payroll/PayslipPage';

export default function Page() {
  const { id } = useParams<{ id: string }>();
  return <PayslipPage path={`/api/v1/me/payslips/${id}`} back={{ href: '/app/my-payslips', label: 'All my payslips' }} />;
}
