'use client';

import { useState } from 'react';
import { lotCode, type LotKind } from '@ubos/shared';
import { Field, Input } from '@/components/ui';
import { dayText } from '@/lib/business';
import { t } from '@/lib/i18n';
import type { LotPick, LotsHere } from '@/lib/lots';

/** Which pieces go out. Batches may be left empty: then what ends first goes first. Serial numbers are ticked, or scanned. */
export function LotPicker({ kind, here, need, value, onChange }: { kind: LotKind; here: LotsHere; need: number; value: LotPick[]; onChange: (v: LotPick[]) => void }) {
  const [scan, setScan] = useState('');
  const [miss, setMiss] = useState('');
  const got = (id: string) => value.find((v) => v.lotId === id)?.qty ?? 0, sum = value.reduce((n, v) => n + v.qty, 0);
  const set = (lotId: string, qty: number) => onChange([...value.filter((v) => v.lotId !== lotId), ...(qty > 0 ? [{ lotId, qty }] : [])]);
  if (kind === 'none') return null;
  const loose = here.loose > 0 && <p className="m-0 text-xs text-muted-foreground">{t('{n} pieces here have no number yet.', { n: here.loose })}</p>;
  if (kind === 'batch') return (
    <div className="flex flex-col gap-1">
      {here.lots.map((l) => (
        <label key={l.lotId} className="flex flex-wrap items-center gap-2 text-sm">
          <Input type="number" min={0} max={Math.min(l.qty, need)} className="w-20" placeholder="0" value={got(l.lotId) || ''} onChange={(e) => set(l.lotId, Number(e.target.value))} />
          <span>{l.code}</span><span className="text-muted-foreground">{t('{n} here', { n: l.qty })}{l.expiresOn && ` · ${t('expires {day}', { day: dayText(l.expiresOn) })}`}</span>
        </label>
      ))}
      <p className={`m-0 text-xs ${sum > need ? 'text-bad' : 'text-muted-foreground'}`}>{sum > need ? t('More numbers than pieces') : t('Leave it empty and UBOS takes what expires first.')}</p>
      {loose}
    </div>
  );
  const find = () => {
    const l = here.lots.find((x) => x.code === lotCode(scan));
    if (l) set(l.lotId, 1);
    setMiss(l ? '' : t('{code} is not in stock here', { code: scan })); setScan('');
  };
  return (
    <div className="flex flex-col gap-2">
      <Field label={t('Scan or type a serial number, then Enter')} hint={miss ? <span className="text-bad">{miss}</span> : t('{n} of {all} chosen', { n: sum, all: need })}><Input value={scan} onChange={(e) => setScan(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); if (scan.trim()) find(); } }} /></Field>
      <div className="flex max-h-48 flex-wrap gap-x-4 gap-y-1 overflow-y-auto">{here.lots.map((l) => <label key={l.lotId} className="flex items-center gap-1 text-sm"><input type="checkbox" checked={got(l.lotId) > 0} disabled={!got(l.lotId) && sum >= need} onChange={(e) => set(l.lotId, e.target.checked ? 1 : 0)} />{l.code}</label>)}</div>
      {loose}
    </div>
  );
}
