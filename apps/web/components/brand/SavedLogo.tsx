'use client';

import { useEffect, useState } from 'react';
import { Button, Card } from '@/components/ui';
import { askConfirm } from '@/components/Dialogs';
import { brand, kitLogo, type KitView } from '@/lib/brand';
import { t } from '@/lib/i18n';

/** The logo in use, and one button to use it for the customer portal and certificates too. */
export function SavedLogo({ view, canPortal, run }: { view: KitView; canPortal: boolean; run: (what: string, job: () => Promise<string | void>) => Promise<void> }) {
  const [url, setUrl] = useState('');
  useEffect(() => { let on = true; kitLogo(view, 'color').then((l) => { if (on) setUrl(l?.url ?? ''); }).catch(() => undefined); return () => { on = false; }; }, [view]);
  const toPortal = () => run('portal', async () => {
    if (!(await askConfirm(t('Use this logo and colour on the customer portal and certificates? They take the place of the ones there now.'), t('Use there too')))) return;
    await brand('/portal', 'POST');
    return t('The customer portal and certificates use this logo now.');
  });
  return (
    <Card title={t('Your logo')} actions={canPortal && <Button size="sm" variant="outline" onClick={toPortal}>{t('Use on the portal and certificates')}</Button>}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <div className="flex h-36 items-center justify-center rounded-md border border-solid border-border bg-white p-4">{url && <img src={url} alt={view.kit.name} className="max-h-full max-w-full object-contain" />}</div>
    </Card>
  );
}
