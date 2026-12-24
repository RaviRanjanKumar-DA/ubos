'use client';

import { calendarDays, NETWORKS, shiftMonth } from '@ubos/shared';
import { Badge, Button } from '@/components/ui';
import { dayText } from '@/lib/business';
import { t } from '@/lib/i18n';
import { istDay } from '@/lib/ist';
import { monthLabel } from '@/lib/payroll';
import { STATE_TONE, type SocialPost } from '@/lib/social';

const time = (d: string) => new Date(d).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit' });
/** The state that needs attention most stands for the whole post. */
const worst = (p: SocialPost) => (['failed', 'unsure', 'todo', 'sending', 'waiting', 'posted'] as const).find((s) => p.targets.some((x) => x.state === s)) ?? 'waiting';

/** A month of posts: a grid on a big screen, only the days with posts on a phone. */
export function MonthView({ month, setMonth, posts, onOpen, onDay }: { month: string; setMonth: (m: string) => void; posts: SocialPost[]; onOpen: (p: SocialPost) => void; onDay: (day: string) => void }) {
  const today = istDay(new Date()), byDay = new Map<string, SocialPost[]>();
  for (const p of posts) { const d = istDay(new Date(p.publishAt!)); byDay.set(d, [...(byDay.get(d) ?? []), p]); }
  const names = [t('Mon'), t('Tue'), t('Wed'), t('Thu'), t('Fri'), t('Sat'), t('Sun')];
  const chip = (p: SocialPost) => (
    <button key={p.id} type="button" className="block w-full cursor-pointer overflow-hidden rounded border-0 bg-transparent p-0 text-left font-[inherit]" onClick={() => onOpen(p)}>
      <Badge tone={STATE_TONE[worst(p)]}>{time(p.publishAt!)} · {[...new Set(p.targets.map((x) => NETWORKS[x.network].label))].join(', ')}</Badge>
      <span className="block truncate text-xs">{p.text || t('Photo')}</span>
    </button>
  );
  return (
    <>
      <div className="mb-3 flex items-center gap-2">
        <Button size="sm" variant="outline" aria-label={t('Earlier month')} onClick={() => setMonth(shiftMonth(month, -1))}>‹</Button>
        <b className="min-w-24 text-center">{monthLabel(month)}</b>
        <Button size="sm" variant="outline" aria-label={t('Next month')} onClick={() => setMonth(shiftMonth(month, 1))}>›</Button>
      </div>
      <div className="hidden grid-cols-7 gap-px! bg-border md:grid">
        {names.map((n) => <div key={n} className="bg-card p-2 text-center text-xs font-medium">{n}</div>)}
        {calendarDays(month).map((d) => (
          <div key={d} className={`flex min-h-24 min-w-0 flex-col gap-1 bg-card p-1 ${d.startsWith(month) ? '' : 'opacity-50'}`}>
            <button type="button" disabled={d < today} aria-label={t('New post on {day}', { day: dayText(d) })} className={`w-fit cursor-pointer font-[inherit] rounded border-0 px-1.5 text-xs ${d === today ? 'bg-primary text-primary-foreground' : 'bg-transparent text-muted-foreground'}`} onClick={() => onDay(d)}>{Number(d.slice(8))}</button>
            {byDay.get(d)?.map(chip)}
          </div>
        ))}
      </div>
      <div className="flex flex-col gap-3 md:hidden">
        {[...byDay].filter(([d]) => d.startsWith(month)).map(([d, list]) => <div key={d} className="flex flex-col gap-1"><b className="text-sm">{dayText(d)}</b>{list.map(chip)}</div>)}
        {!posts.length && <p className="m-0 text-sm text-muted-foreground">{t('No posts in this month.')}</p>}
      </div>
    </>
  );
}
