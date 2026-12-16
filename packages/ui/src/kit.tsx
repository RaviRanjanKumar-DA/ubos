/**
 * UBOS UI kit: the building blocks pages compose, built on the shadcn/ui components next to this file
 * (components/button.tsx, card.tsx, table.tsx …). Same names and props as before, so every page using the kit gets the
 * shadcn look at once. Layout via Tailwind classes through `className`.
 * Rule: pages compose these; calculations live in lib files (packages/shared, apps/web/lib or apps/console/lib), not in pages.
 */
import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode, SelectHTMLAttributes } from 'react';
import { cn } from './utils';
import { Button as UiButton } from './components/button';
import { Badge as UiBadge } from './components/badge';
import { Card as UiCard, CardAction, CardContent, CardHeader, CardTitle } from './components/card';
import { Input as UiInput } from './components/input';
import { Label } from './components/label';
import { Skeleton } from './components/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from './components/table';

export type Tone = 'brand' | 'ok' | 'warn' | 'bad' | 'grey';

export function PageHeader({ title, note, actions }: { title: ReactNode; note?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="page-head">
      <div><h1>{title}</h1>{note && <p className="small muted page-note">{note}</p>}</div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function Card({ title, actions, children, className }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <UiCard className={cn('gap-4 py-5', className)}>
      {(title || actions) && (
        <CardHeader className="px-5">
          {title && <CardTitle className="text-base">{title}</CardTitle>}
          {actions && <CardAction className="flex flex-wrap gap-2">{actions}</CardAction>}
        </CardHeader>
      )}
      <CardContent className="px-5">{children}</CardContent>
    </UiCard>
  );
}

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'outline' | 'ghost' | 'danger'; size?: 'sm' | 'md' };
const BUTTON_VARIANT = { primary: 'default', outline: 'outline', ghost: 'ghost', danger: 'destructive' } as const;
export function Button({ variant = 'primary', size = 'md', type = 'button', ...rest }: ButtonProps) {
  return <UiButton type={type} variant={BUTTON_VARIANT[variant]} size={size === 'sm' ? 'sm' : 'default'} {...rest} />;
}

const TONE: Record<Tone, string> = {
  brand: 'bg-brand-50 text-brand',
  ok: 'bg-ok-bg text-ok',
  warn: 'bg-warn-bg text-warn',
  bad: 'bg-bad-bg text-bad',
  grey: 'bg-secondary text-muted-foreground',
};
export function Badge({ tone = 'brand', children }: { tone?: Tone; children: ReactNode }) {
  return <UiBadge variant="outline" className={cn('border-transparent', TONE[tone])}>{children}</UiBadge>;
}

export function Tabs<T extends string>({ value, onChange, items }: { value: T; onChange: (v: T) => void; items: [T, ReactNode][] }) {
  return (
    <div role="tablist" className="mb-3 flex flex-wrap gap-2">
      {items.map(([k, label]) => (
        <UiButton key={k} role="tab" aria-selected={value === k} type="button" size="sm" variant={value === k ? 'default' : 'outline'} className="rounded-full" onClick={() => onChange(k)}>
          {label}
        </UiButton>
      ))}
    </div>
  );
}

export function Field({ label, hint, children, className }: { label: ReactNode; hint?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <Label className={cn('flex flex-col items-stretch gap-1.5 font-normal', className)}>
      <span className="font-medium">{label}</span>
      {children}
      {hint && <span className="text-xs text-muted-foreground">{hint}</span>}
    </Label>
  );
}

export function Input({ className, ...rest }: InputHTMLAttributes<HTMLInputElement>) {
  return <UiInput className={className} {...rest} />;
}

/** Native select (works with forms and phones' pickers), styled like the shadcn inputs. */
export function Select({ className, options, ...rest }: SelectHTMLAttributes<HTMLSelectElement> & { options: [string, ReactNode][] }) {
  return (
    <select
      data-slot="select"
      className={cn('h-9 w-full min-w-0 rounded-md border border-input bg-transparent px-3 py-1 text-base shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 md:text-sm', className)}
      {...rest}
    >
      {options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
    </select>
  );
}

export function Stat({ label, value, note }: { label: ReactNode; value: ReactNode; note?: ReactNode }) {
  return (
    <UiCard className="m-0 gap-1 px-4 py-4">
      <div className="text-sm text-muted-foreground">{label}</div>
      <div className="text-xl font-bold">{value}</div>
      {note && <div className="text-xs text-muted-foreground">{note}</div>}
    </UiCard>
  );
}

export function StatRow({ children }: { children: ReactNode }) {
  return <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4">{children}</div>;
}

/** A message line: errors in red, everything else as a notice. Renders nothing when empty. */
export function Message({ kind = 'notice', children }: { kind?: 'error' | 'notice'; children?: ReactNode }) {
  if (!children) return null;
  return (
    <div role={kind === 'error' ? 'alert' : 'status'} className={cn('mb-3 rounded-md px-3 py-2 text-sm', kind === 'error' ? 'bg-bad-bg text-bad' : 'bg-brand-50 text-brand')}>
      {children}
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="text-sm text-muted-foreground">{children}</p>;
}

export interface Column<R> { key: string; label: ReactNode; render: (row: R) => ReactNode; align?: 'right' }
export function DataTable<R>({ rows, columns, rowKey, empty = 'Nothing here yet.' }: { rows: R[] | null | undefined; columns: Column<R>[]; rowKey: (r: R) => string; empty?: ReactNode }) {
  if (!rows) return <div className="space-y-2" aria-busy="true"><Skeleton className="h-8 w-full" /><Skeleton className="h-8 w-full" /><Skeleton className="h-8 w-2/3" /></div>;
  if (!rows.length) return <Empty>{empty}</Empty>;
  return (
    <Table>
      <TableHeader>
        <TableRow>{columns.map((c) => <TableHead key={c.key} className={c.align === 'right' ? 'text-right' : undefined}>{c.label}</TableHead>)}</TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((r) => (
          <TableRow key={rowKey(r)}>{columns.map((c) => <TableCell key={c.key} className={cn('whitespace-normal', c.align === 'right' && 'text-right tabular-nums')}>{c.render(r)}</TableCell>)}</TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
