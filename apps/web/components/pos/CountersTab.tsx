'use client';

import { useState } from 'react';
import { askConfirm } from '@/components/Dialogs';
import { Badge, Button, Card, Empty, Message } from '@/components/ui';
import { errorText } from '@/lib/download';
import { POS, send, when, type CounterList, type CounterRow } from '@/lib/pos';
import { t } from '@/lib/i18n';
import { CounterForm } from './CounterForm';

/** The counters of the business line: open one, or change how it works. */
export function CountersTab({ d, reload }: { d: CounterList; reload: () => void }) {
  const [edit, setEdit] = useState<CounterRow | 'new' | null>(null), [err, setErr] = useState('');
  const put = async (c: CounterRow) => { if (!c.isArchived && !(await askConfirm(t('Put {name} away? Its bills stay.', { name: c.name }), t('Put away')))) return; try { setErr(''); await send(`${POS}/counters/${c.id}`, { isArchived: !c.isArchived }, 'PATCH'); reload(); } catch (e) { setErr(errorText(e)); } };
  return (
    <>
      <Message kind="error">{err}</Message>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 md:grid-cols-2 xl:grid-cols-3">
        {d.counters.map((c) => (
          <Card key={c.id} title={c.name} actions={c.isArchived ? <Badge tone="grey">{t('Put away')}</Badge> : c.open ? <Badge tone="ok">{t('Open now')}</Badge> : <Badge tone="grey">{t('Closed')}</Badge>}>
            <p className="muted mt-0 text-sm">{c.open ? t('Opened by {name}, {when}.', { name: c.open.by, when: when(c.open.openedAt) }) : t('Nobody is at this counter now.')}</p>
            <div className="flex flex-wrap gap-2">
              {!c.isArchived && <a className="btn" href={`/counter?counter=${c.id}`} aria-disabled={!d.ready}>{c.open ? t('To the counter') : t('Open the counter')}</a>}
              {d.canManage && <Button variant="outline" onClick={() => setEdit(c)}>{t('Settings')}</Button>}
              {d.canManage && <Button variant="ghost" onClick={() => put(c)}>{c.isArchived ? t('Bring back') : t('Put away')}</Button>}
            </div>
          </Card>
        ))}
      </div>
      {!d.counters.length && <Card><Empty>{d.canManage ? t('No counter yet. Add the first one: a name is enough.') : t('No counter yet. Your manager has to add one.')}</Empty></Card>}
      {d.canManage && <div className="mt-4"><Button onClick={() => setEdit('new')}>{t('New counter')}</Button></div>}
      {edit && <CounterForm c={edit === 'new' ? null : edit} locations={d.locations} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); reload(); }} />}
    </>
  );
}
