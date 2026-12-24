'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { use, useState } from 'react';
import { api } from '@/lib/api';
import { errorText } from '@/lib/download';
import { t } from '@/lib/i18n';
import { apiKey, useApi, useQueryClient } from '@/lib/query';
import { askConfirm } from '@/components/Dialogs';
import { Papers } from '@/components/tests/Papers';
import { Questions } from '@/components/tests/Questions';
import { TestSettings } from '@/components/tests/TestSettings';
import type { TestData } from '@/components/tests/types';
import { Badge, Button, Message, PageHeader, Tabs } from '@/components/ui';

type Tab = 'questions' | 'settings' | 'papers';

export default function TestPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const path = `/api/v1/assessments/${id}`;
  const qc = useQueryClient();
  const router = useRouter();
  const asked = useSearchParams();
  const [tab, setTab] = useState<Tab>(asked.get('tab') === 'papers' || asked.get('attempt') ? 'papers' : 'questions');
  const [msg, setMsg] = useState<{ kind: 'error' | 'notice'; text: string } | null>(null);
  const { data: a, error } = useApi<TestData>(path);
  if (!a) return <><PageHeader title={t('Test')} /><Message kind={error ? 'error' : 'notice'}>{error?.message ?? t('Loading…')}</Message></>;

  /** Runs one change, then shows the test as the server has it. */
  const run = async (fn: () => Promise<unknown>, done?: string) => {
    setMsg(null);
    let ok = true;
    try { await fn(); if (done) setMsg({ kind: 'notice', text: done }); } catch (e) { ok = false; setMsg({ kind: 'error', text: errorText(e) }); }
    await qc.invalidateQueries({ predicate: (q) => q.queryKey.some((k) => typeof k === 'string' && k.startsWith('/api/v1/assessments')) });
    return ok;
  };
  const publish = () => run(() => api(path, { method: 'PATCH', body: { isPublished: !a.isPublished } }), a.isPublished ? t('The test is a draft again. Students do not see it.') : t('The test is published. Students of the course see it in the customer portal.'));
  const remove = async () => {
    if (!(await askConfirm(t('Remove this test? Students no longer see it. The papers they handed in are kept.'), t('Remove')))) return;
    if (await run(() => api(`${path}/archive`, { method: 'POST' }))) { qc.removeQueries({ queryKey: apiKey(path) }); router.push('/app/tests'); }
  };
  const total = a.questions.reduce((n, q) => n + q.marks, 0);
  return (
    <>
      <PageHeader title={a.title} note={<><Link href="/app/tests">{t('All tests')}</Link> · {a.course} · {t('Questions: {n}, marks: {m}', { n: a.questions.length, m: total })}</>}
        actions={<>{a.isPublished ? <Badge tone="ok">{t('Published')}</Badge> : <Badge tone="warn">{t('Draft')}</Badge>}<Button variant="ghost" onClick={remove}>{t('Remove')}</Button><Button variant={a.isPublished ? 'outline' : 'primary'} onClick={publish}>{a.isPublished ? t('Back to draft') : t('Publish')}</Button></>} />
      <Tabs<Tab> value={tab} onChange={setTab} items={[['questions', t('Questions')], ['settings', t('Settings')], ['papers', t('Papers handed in')]]} />
      <Message kind={msg?.kind}>{msg?.text}</Message>
      {tab === 'questions' && <Questions test={a} path={path} run={run} />}
      {tab === 'settings' && <TestSettings test={a} path={path} run={run} />}
      {tab === 'papers' && <Papers path={path} run={run} first={asked.get('attempt')} />}
    </>
  );
}
