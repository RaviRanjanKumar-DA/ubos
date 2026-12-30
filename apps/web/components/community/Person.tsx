import { t } from '@/lib/i18n';
import type { By, Hidden } from './types';

export const when = (d: string) => new Date(d).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
export function Name({ by, team }: { by: By; team: string }) {
  return <><b className="min-w-0 break-words">{by.team ? team : by.name}</b>{by.team && <span className="badge ok">{t('Team')}</span>}{by.mine && !by.team && <span className="badge grey">{t('You')}</span>}{by.blocked && <span className="badge bad">{t('Blocked')}</span>}</>;
}
export function HiddenBadge({ why }: { why: Hidden }) {
  return why && <span className="badge warn">{why === 'reports' ? t('Hidden until the team has looked') : t('Hidden by the team')}</span>;
}
