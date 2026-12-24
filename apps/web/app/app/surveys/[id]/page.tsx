'use client';

import { use, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { api, ApiError } from '@/lib/api';
import { t } from '@/lib/i18n';
import { apiKey, useApi, useQueryClient } from '@/lib/query';
import { useShell } from '@/components/AppShell';
import { askConfirm } from '@/components/Dialogs';
import { SurveyAnswers, SurveyFigures } from '@/components/surveys/SurveyResults';
import { SurveyForm, type SurveyData } from '@/components/surveys/SurveyForm';
import { Badge, Button, Card, Message, PageHeader, Tabs } from '@/components/ui';

type Tab = 'results' | 'answers' | 'settings';
interface Detail extends SurveyData { id: string; updatedAt: string; openUrl: string | null; openQr: string | null; canManage: boolean }

function OpenLink({ url, qr }: { url: string; qr: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <Card title={t('Open link and QR code')} className="mb-4">
      <div className="flex flex-wrap items-center gap-4">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={qr} alt={t('QR code of the survey')} width={128} height={128} className="rounded" />
        <div className="min-w-0 flex-1 space-y-2 text-sm">
          <p className="m-0 break-all">{url}</p>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={() => navigator.clipboard.writeText(url).then(() => setCopied(true)).catch(() => undefined)}>{copied ? t('Link copied') : t('Copy link')}</Button>
            <a className="btn sm outline" href={qr} download="survey-qr.png">{t('Download QR')}</a>
          </div>
        </div>
      </div>
    </Card>
  );
}

export default function SurveyPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { can } = useShell();
  const router = useRouter();
  const qc = useQueryClient();
  const asked = useSearchParams().get('tab');
  const [tab, setTab] = useState<Tab>(asked === 'answers' ? 'answers' : 'results');
  const [msg, setMsg] = useState<{ kind: 'error' | 'notice'; text: string } | null>(null);
  const { data: s, error } = useApi<Detail>(`/api/v1/surveys/${id}`);
  if (!s) return <><PageHeader title={t('Survey')} /><Message kind={error ? 'error' : 'notice'}>{error?.message ?? t('Loading…')}</Message></>;
  const remove = async () => {
    if (!(await askConfirm(t('Remove this survey? Links already sent stop working. The answers are kept in the customer’s history.'), t('Remove')))) return;
    try { await api(`/api/v1/surveys/${id}`, { method: 'DELETE' }); await qc.invalidateQueries({ queryKey: apiKey('/api/v1/surveys') }); router.push('/app/surveys'); }
    catch (e) { setMsg({ kind: 'error', text: e instanceof ApiError ? e.message : t('Could not save') }); }
  };
  const saved = async () => { await qc.invalidateQueries({ queryKey: apiKey(`/api/v1/surveys/${id}`) }); await qc.invalidateQueries({ queryKey: apiKey('/api/v1/surveys') }); setMsg({ kind: 'notice', text: t('Saved') }); };
  return (
    <>
      <PageHeader title={<>{s.name} {!s.isActive && <Badge tone="grey">{t('Off')}</Badge>}</>} note={<Link href="/app/surveys">{t('All surveys')}</Link>} actions={s.canManage && tab === 'settings' && <Button variant="outline" onClick={remove}>{t('Remove')}</Button>} />
      <Tabs<Tab> value={tab} onChange={(v) => { setTab(v); setMsg(null); }} items={[['results', t('Results')], ['answers', t('Answers')], ...(s.canManage ? [['settings', t('Settings')] as [Tab, string]] : [])]} />
      <Message kind={msg?.kind}>{msg?.text}</Message>
      {tab === 'results' && <>{s.isActive && s.openUrl && s.openQr && <OpenLink url={s.openUrl} qr={s.openQr} />}<SurveyFigures id={id} /></>}
      {tab === 'answers' && <SurveyAnswers id={id} canExport={can('crm.lead.export')} />}
      {tab === 'settings' && <SurveyForm key={s.updatedAt} id={id} initial={s} onSaved={saved} />}
    </>
  );
}
