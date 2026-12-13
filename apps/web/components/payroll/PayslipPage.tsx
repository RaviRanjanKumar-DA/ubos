'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Message, PageHeader } from '@/components/ui';
import { api } from '@/lib/api';
import { errorText } from '@/lib/download';
import type { PayslipView } from '@/lib/payroll';
import { PayslipCard } from './PayslipCard';

/** A payslip page for HR (`/api/v1/payroll/payslips/:id`) or the employee (`/api/v1/me/payslips/:id`). */
export function PayslipPage({ path, back }: { path: string; back: { href: string; label: string } }) {
  const [p, setP] = useState<PayslipView | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => { api<PayslipView>(path).then(setP).catch((e) => setErr(errorText(e))); }, [path]);
  return (
    <>
      <PageHeader title={p ? `Payslip · ${p.monthName}` : 'Payslip'} note={<Link href={back.href}>{back.label}</Link>} />
      <Message kind="error">{err}</Message>
      {p ? <PayslipCard p={p} /> : !err && <p className="muted">Loading…</p>}
    </>
  );
}
