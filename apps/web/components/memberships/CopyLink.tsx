'use client';

import { useState } from 'react';
import { t } from '@/lib/i18n';
import { Button } from '@/components/ui';

export function CopyLink({ url, label }: { url: string; label: string }) {
  const [done, setDone] = useState(false);
  const copy = () => navigator.clipboard.writeText(url).then(() => { setDone(true); setTimeout(() => setDone(false), 2000); }).catch(() => undefined);
  return <Button size="sm" variant="outline" onClick={copy}>{done ? t('Copied') : label}</Button>;
}
