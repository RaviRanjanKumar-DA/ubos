'use client';

import { useParams } from 'next/navigation';
import { PayslipPage } from '@/components/payroll/PayslipPage';

export default function Page() {
  const { id } = useParams<{ id: string }>();
  return <PayslipPage path={`/api/v1/payroll/payslips/${id}`} back={{ href: '/app/payroll', label: 'Payroll' }} />;
}
