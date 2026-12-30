'use client';

import { useEffect, useRef, useState } from 'react';
import { FILES, safeItemName } from '@ubos/shared';
import { askConfirm } from '@/components/Dialogs';
import { Button } from '@/components/ui';
import { errorText } from '@/lib/download';
import { sendFile, type FolderView } from '@/lib/files';
import { t } from '@/lib/i18n';

interface Item { key: number; name: string; pct: number; state: 'waiting' | 'going' | 'done' | 'failed' | 'stopped'; why?: string }

/** Choose files or drop them here. They go one after the other, and each can be stopped. */
export function Uploads({ folder, onArrived }: { folder: FolderView; onArrived: () => void }) {
  const [items, setItems] = useState<Item[]>([]), [over, setOver] = useState(false), pick = useRef<HTMLInputElement>(null), queue = useRef<Promise<unknown>>(Promise.resolve()), stops = useRef(new Map<number, AbortController>()), next = useRef(1);
  const set = (key: number, change: Partial<Item>) => setItems((l) => l.map((x) => (x.key === key ? { ...x, ...change } : x))), going = items.some((i) => i.state === 'waiting' || i.state === 'going');
  useEffect(() => { if (!going) return; const warn = (e: BeforeUnloadEvent) => e.preventDefault(); window.addEventListener('beforeunload', warn); return () => window.removeEventListener('beforeunload', warn); }, [going]);
  const add = async (list: File[]) => {
    for (const file of list) {
      const key = next.current++, same = folder.files.find((f) => f.name.toLowerCase() === safeItemName(file.name).toLowerCase());
      const bad = file.size === 0 ? t('The file is empty') : file.size > FILES.maxBytes ? t('A file can have at most 200 MB') : '';
      const version = !bad && same ? await askConfirm(t('“{name}” is already here. Save it as a new version? “Go back” keeps both files.', { name: same.name }), t('New version')) : false;
      setItems((l) => [...l, { key, name: file.name, pct: 0, state: bad ? 'failed' : 'waiting', why: bad }]);
      if (bad) continue;
      const stop = new AbortController(); stops.current.set(key, stop);
      queue.current = queue.current.then(async () => {
        if (stop.signal.aborted) return set(key, { state: 'stopped' });
        set(key, { state: 'going' });
        try { const ok = await sendFile(folder.id, file, version && same ? same.id : null, (pct) => set(key, { pct }), stop.signal); set(key, { state: ok ? 'done' : 'stopped' }); if (ok) onArrived(); } catch (e) { set(key, { state: 'failed', why: errorText(e) }); }
      });
    }
  };
  return (
    <div className={`rounded-md border border-dashed p-3 ${over ? 'border-primary bg-accent' : 'border-border'}`} onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={(e) => { e.preventDefault(); setOver(false); void add([...e.dataTransfer.files]); }}>
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <Button onClick={() => pick.current?.click()}>{t('Add files')}</Button><span className="text-muted-foreground">{t('or drop them here. Up to 200 MB each.')}</span>
        <input ref={pick} type="file" multiple hidden aria-label={t('Add files')} onChange={(e) => { void add([...(e.target.files ?? [])]); e.target.value = ''; }} />
      </div>
      {items.length > 0 && (
        <ul className="m-0 mt-3 flex list-none flex-col gap-2 p-0" aria-live="polite">
          {items.map((i) => (
            <li key={i.key} className="flex flex-wrap items-center gap-2 text-sm">
              <span className="min-w-32 flex-1 break-words">{i.name}</span>
              {i.state === 'going' && <progress className="h-2 w-28" max={100} value={i.pct} aria-label={i.name} />}
              <span className={i.state === 'failed' ? 'text-destructive' : 'text-muted-foreground'}>{i.state === 'going' ? `${i.pct}%` : i.state === 'waiting' ? t('Waiting') : i.state === 'done' ? t('Done') : i.state === 'stopped' ? t('Stopped') : t(i.why ?? '')}</span>
              {(i.state === 'going' || i.state === 'waiting') && <Button size="sm" variant="ghost" onClick={() => stops.current.get(i.key)?.abort()}>{t('Stop')}</Button>}
            </li>
          ))}
          {!going && <li><Button size="sm" variant="ghost" onClick={() => setItems([])}>{t('Clear the list')}</Button></li>}
        </ul>
      )}
    </div>
  );
}
