'use client';

import { waText, type WaExtras } from '@ubos/shared';
import { t } from '@/lib/i18n';

const FORMAT: Record<string, string> = { IMAGE: 'Photo', VIDEO: 'Video', DOCUMENT: 'PDF', LOCATION: 'Map' };

/** A message as the customer sees it in WhatsApp: heading, text, small text and buttons. */
export function WaPreview({ body, variables, extras, value }: { body: string; variables: string[]; extras: WaExtras; value: (fill: string) => string }) {
  const h = extras.header, text = waText({ body, variables, extras: { ...extras, footer: undefined, header: undefined } }, value);
  const head = h?.format === 'TEXT' ? (h.text ?? '').replace(/\{\{1\}\}/, h.fill ? value(h.fill) : '{{1}}') : null;
  return (
    <div className="max-w-sm rounded-lg bg-secondary p-3" aria-label={t('How it looks')}>
      <div className="rounded-lg border border-border bg-card p-2.5 text-sm shadow-sm">
        {h && h.format !== 'TEXT' && <div className="mb-2 grid h-24 place-items-center rounded-md bg-secondary text-muted-foreground">{t(FORMAT[h.format] ?? h.format)}</div>}
        {head && <div className="mb-1 font-semibold break-words">{head}</div>}
        <div className="whitespace-pre-wrap break-words">{text || t('Your message')}</div>
        {extras.footer && <div className="mt-1 text-xs text-muted-foreground break-words">{extras.footer}</div>}
      </div>
      {(extras.buttons ?? []).map((b, i) => <div key={i} className="mt-1 rounded-lg border border-border bg-card px-2 py-1.5 text-center text-sm font-medium text-brand">{b.text || t('Button')}</div>)}
    </div>
  );
}
