'use client';

import { useState } from 'react';
import { quickNames, type NameIdea } from '@ubos/shared';
import { Button, Card, Field, Input, Message, Select } from '@/components/ui';
import { brand, type Kit } from '@/lib/brand';
import { errorText } from '@/lib/download';
import { t } from '@/lib/i18n';

/** Name ideas, and where to check that nobody else owns the name. */
export function NamesTab({ kit, aiOn, onPick }: { kit: Kit; aiOn: boolean; onPick: (i: NameIdea, about: string) => void }) {
  const [f, setF] = useState({ about: kit.about, word: '', style: '', language: 'any' });
  const [ideas, setIdeas] = useState<NameIdea[]>([]);
  const [round, setRound] = useState(0);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const ask = async (e: React.FormEvent) => {
    e.preventDefault(); setErr(''); setBusy(true);
    try { const r = await brand<{ ideas: NameIdea[] }>('/names', 'POST', { ...f, not: ideas.slice(0, 60).map((i) => i.name) }); setIdeas([...r.ideas, ...ideas]); } catch (x) { setErr(errorText(x)); }
    setBusy(false);
  };
  const quick = () => { setErr(''); setIdeas(quickNames(f.word || f.about.split(/\s+/)[0] || '', round)); setRound(round + 1); };
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <Card title={t('Find a name')}>
        <form onSubmit={ask} className="grid gap-3 md:grid-cols-2">
          <Field className="md:col-span-2" label={t('What does the business do?')}><Input required minLength={3} maxLength={300} value={f.about} placeholder={t('Home-made sweets and snacks, delivered in Pune')} onChange={(e) => setF({ ...f, about: e.target.value })} /></Field>
          <Field label={t('A word you like (optional)')}><Input maxLength={40} value={f.word} onChange={(e) => setF({ ...f, word: e.target.value })} /></Field>
          <Field label={t('Language of the name')}><Select value={f.language} onChange={(e) => setF({ ...f, language: e.target.value })} options={[['any', t('Any')], ['english', t('English')], ['hindi', t('Hindi')]]} /></Field>
          <div className="flex flex-wrap gap-2 md:col-span-2">
            {aiOn && <Button type="submit" disabled={busy}>{busy ? t('Thinking…') : ideas.length ? t('More ideas from AI') : t('Ideas from AI')}</Button>}
            <Button variant={aiOn ? 'outline' : 'primary'} disabled={!f.word.trim() && !f.about.trim()} onClick={quick}>{t('Simple ideas')}</Button>
          </div>
          {!aiOn && <p className="m-0 text-sm text-muted-foreground md:col-span-2">{t('Simple ideas join your own word with common ones. For better names, an admin can add a Claude key in Settings → AI assistant.')}</p>}
        </form>
        <Message kind="error">{err}</Message>
      </Card>
      {!!ideas.length && (
        <Card title={t('Ideas')}>
          <ul className="m-0 grid list-none gap-3 p-0 md:grid-cols-2">
            {ideas.map((i) => (
              <li key={i.name} className="flex flex-col items-start gap-2 rounded-md border border-solid border-border p-3">
                <b className="text-lg">{i.name}</b>
                {i.meaning && <span className="text-sm">{i.meaning}</span>}
                {i.tagline && <span className="text-sm text-muted-foreground">{i.tagline}</span>}
                <Button size="sm" variant="outline" onClick={() => onPick(i, f.about)}>{t('Make a logo with this name')}</Button>
              </li>
            ))}
          </ul>
        </Card>
      )}
      <Card title={t('Before you decide')}>
        <p className="m-0 mb-2 text-sm">{t('UBOS does not check whether a name is free. Search it yourself before you print anything:')}</p>
        <ul className="m-0 flex flex-col gap-1 pl-5 text-sm">
          <li><a href="https://tmrsearch.ipindia.gov.in/tmrpublicsearch" target="_blank" rel="noopener noreferrer">{t('Trademark search')}</a></li>
          <li><a href="https://www.mca.gov.in" target="_blank" rel="noopener noreferrer">{t('Company and LLP names (MCA)')}</a></li>
          <li><a href="https://www.registry.in" target="_blank" rel="noopener noreferrer">{t('Website address (.in)')}</a></li>
        </ul>
      </Card>
    </div>
  );
}
