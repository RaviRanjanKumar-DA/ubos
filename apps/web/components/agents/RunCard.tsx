'use client';

import { Badge, Button } from '@/components/ui';
import { actionText, actionTone, runText, runTone, triggerText, when, type Run } from '@/lib/agents';

/** One agent run: status, what started it, Claude's summary and every action it took or asked for. */
export function RunCard({ run, onStop, showLead = true }: { run: Run; onStop?: (id: string) => void; showLead?: boolean }) {
  const live = run.status === 'queued' || run.status === 'running';
  return (
    <div className="rounded-lg border border-line p-3">
      <div className="flex flex-wrap items-center gap-2">
        <b>{run.agent}</b>
        {showLead && <a href={`/app/leads/${run.leadId}`} className="small">{run.lead}</a>}
        <Badge tone={runTone(run.status)}>{runText(run.status)}</Badge>
        <span className="small muted">{triggerText(run.trigger)} · {when(run.queuedAt)} · {run.steps} step{run.steps === 1 ? '' : 's'}</span>
        {live && onStop && <Button size="sm" variant="ghost" className="ml-auto" onClick={() => onStop(run.id)}>Stop</Button>}
      </div>
      {(run.summary || run.error) && <p className={`small mb-0 mt-2${run.error ? ' text-bad' : ''}`}>{run.summary ?? run.error}</p>}
      {!!run.actions.length && (
        <ul className="m-0 mt-2 grid list-none gap-1 p-0">
          {run.actions.map((a) => (
            <li key={a.id} className="small flex flex-wrap items-start gap-2">
              <Badge tone={actionTone(a.status)}>{actionText(a.status)}</Badge>
              <span className="min-w-0 flex-1 break-words">{a.text}{a.error && a.status !== 'pending' && <span className="muted"> — {a.error}</span>}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
