import type { ReactNode } from 'react';
import { dayText } from '@/lib/business';
import { t } from '@/lib/i18n';
import type { ChallengeRow } from './types';

/** What a challenge asks for and how it stands; `children` is what this person can do. */
export function ChallengeCard({ c, children }: { c: ChallengeRow; children?: ReactNode }) {
  return (
    <section className="mb-3 rounded-lg border border-solid border-border p-3">
      <div className="flex flex-wrap items-center gap-2"><h3 className="m-0 min-w-0 text-base break-words">{c.title}</h3><span className={`badge ${c.state === 'running' ? 'ok' : 'grey'}`}>{c.state === 'running' ? t('Running') : c.state === 'soon' ? t('Starts on {d}', { d: dayText(c.startsOn) }) : t('Over')}</span></div>
      {c.about && <p className="m-0 mt-1 text-sm whitespace-pre-wrap">{c.about}</p>}
      <p className="m-0 mt-1 text-sm text-muted-foreground">{dayText(c.startsOn)} – {dayText(c.endsOn)} · {t('Check in on {n} of {of} days', { n: c.needDays, of: c.days })}{c.needsPhoto && ` · ${t('with a photo')}`} · {t('Taking part: {n}, finished: {f}', { n: c.people, f: c.finished })}</p>
      {c.mine && <div className="mt-2 flex items-center gap-3 text-sm"><progress className="h-2 w-40" max={c.needDays} value={Math.min(c.mine.done, c.needDays)} aria-label={t('My check-ins')} />{c.mine.finished ? <span className="badge ok">{t('Challenge finished')}</span> : t('{done} of {of}', { done: c.mine.done, of: c.needDays })}</div>}
      {children && <div className="mt-2 flex flex-wrap gap-2">{children}</div>}
    </section>
  );
}
