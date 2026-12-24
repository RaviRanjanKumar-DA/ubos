'use client';

import { useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { cleanCertificateCode } from '@ubos/shared';
import { Button, Card, Field, Input, Message } from '@/components/ui';

/** For someone holding a printed certificate without a phone camera: type the code from it. */
export default function CheckCertificatePage() {
  const { org } = useParams<{ org: string }>();
  const router = useRouter();
  const [raw, setRaw] = useState('');
  const [err, setErr] = useState('');
  const go = (e: React.FormEvent) => {
    e.preventDefault();
    const code = cleanCertificateCode(raw);
    if (code) router.push(`/certificate/${encodeURIComponent(org)}/${code}`); else setErr('This is not a full code. It has 12 letters and digits, like ABCD-EFGH-2345.');
  };
  return (
    <main className="mx-auto max-w-md px-4 py-10">
      <Card title="Check a certificate">
        <form className="flex flex-col gap-3" onSubmit={go}>
          <Field label="Code on the certificate"><Input required maxLength={20} autoCapitalize="characters" autoComplete="off" placeholder="ABCD-EFGH-2345" value={raw} onChange={(e) => setRaw(e.target.value)} /></Field>
          <Message kind="error">{err}</Message>
          <Button type="submit">Check</Button>
        </form>
      </Card>
    </main>
  );
}
