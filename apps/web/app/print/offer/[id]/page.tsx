'use client';

import { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import { OfferSheet } from '@/components/recruitment/OfferSheet';
import { errorText } from '@/lib/download';
import { recruit } from '@/lib/recruitment';

interface View { organization: string; letter: string; answeredAt: string | null; acceptedName: string | null }

/** Printable offer letter (browser "Save as PDF"). */
export default function OfferPrint() {
  const { id } = useParams<{ id: string }>(), [o, setO] = useState<View | null>(null), [err, setErr] = useState('');
  useEffect(() => { recruit<View>(`/offers/${id}`, 'GET').then(setO).catch((e) => setErr(errorText(e))); }, [id]);
  if (err) return <div className="error m-6">{err}</div>;
  if (!o) return <div className="muted m-6">Loading…</div>;
  return <div className="ct-shell"><div className="ct-top no-print"><span /><button className="btn sm" onClick={() => window.print()}>Print / Save as PDF</button></div><OfferSheet {...o} /></div>;
}
