'use client';

import { useEffect, useState } from 'react';
import { Button, Field, Input, Message, Select } from '@/components/ui';
import { api } from '@/lib/api';
import { sendable, type Template } from '@/lib/chats';
import { errorText } from '@/lib/download';
import { t } from '@/lib/i18n';

/** Writes first to a new number. WhatsApp allows it only with an approved template. */
export function StartChat({ onClose, onDone }: { onClose: () => void; onDone: (id: string) => void }) {
  const [f, setF] = useState({ name: '', mobile: '', templateId: '' }), [list, setList] = useState<Template[]>([]), [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  useEffect(() => { api<{ templates: Template[] }>('/api/v1/message-templates').then((r) => setList(sendable(r.templates))).catch(() => setList([])); }, []);
  const send = async () => { setBusy(true); setErr(''); try { onDone((await api<{ conversationId: string }>('/api/v1/conversations/start', { method: 'POST', body: f })).conversationId); } catch (e) { setErr(errorText(e)); setBusy(false); } };
  return (
    <div className="modal-bg" onClick={onClose}>
      <form className="modal flex flex-col gap-4" role="dialog" aria-label={t('New WhatsApp chat')} onClick={(e) => e.stopPropagation()} onSubmit={(e) => { e.preventDefault(); void send(); }}>
        <h2 className="m-0">{t('New WhatsApp chat')}</h2>
        <Message kind="error">{err}</Message>
        <Field label={t('Name')}><Input required minLength={2} maxLength={120} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label={t('Mobile')}><Input required inputMode="tel" maxLength={20} value={f.mobile} onChange={(e) => setF({ ...f, mobile: e.target.value })} /></Field>
        <Field label={t('Approved template')} hint={list.find((x) => x.id === f.templateId)?.body ?? t('WhatsApp lets a business write first only with a template that Meta approved.')}><Select required value={f.templateId} onChange={(e) => setF({ ...f, templateId: e.target.value })} options={[['', list.length ? t('Choose a template…') : t('No templates yet')], ...list.map((x) => [x.id, x.name] as [string, string])]} /></Field>
        <div className="flex justify-end gap-2"><Button variant="ghost" onClick={onClose}>{t('Cancel')}</Button><Button type="submit" disabled={busy || !f.templateId}>{busy ? t('Sending…') : t('Send')}</Button></div>
      </form>
    </div>
  );
}
