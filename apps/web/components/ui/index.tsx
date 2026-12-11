/**
 * UBOS UI kit: small reusable building blocks for every new page. They wrap the shared design system
 * (styles/ubos.css: .btn, .card, .badge, .table …) and take Tailwind classes through `className` for layout.
 * Rule: pages compose these; calculations live in lib files (packages/shared or apps/web/lib), not in pages.
 */
import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode, SelectHTMLAttributes } from 'react';

const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ');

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
    <section className={cx('card', className)}>
      {(title || actions) && <div className="mb-3 flex flex-wrap items-center justify-between gap-2">{title && <h3 className="m-0">{title}</h3>}{actions && <div className="flex flex-wrap gap-2">{actions}</div>}</div>}
      {children}
    </section>
  );
}

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'outline' | 'ghost' | 'danger'; size?: 'sm' | 'md' };
export function Button({ variant = 'primary', size = 'md', className, type = 'button', ...rest }: ButtonProps) {
  return <button type={type} className={cx('btn', variant !== 'primary' && variant, size === 'sm' && 'sm', className)} {...rest} />;
}

export function Badge({ tone = 'brand', children }: { tone?: Tone; children: ReactNode }) {
  return <span className={cx('badge', tone)}>{children}</span>;
}

export function Tabs<T extends string>({ value, onChange, items }: { value: T; onChange: (v: T) => void; items: [T, ReactNode][] }) {
  return <div className="chips mb-3">{items.map(([k, label]) => <button key={k} type="button" className={cx('chip', value === k && 'on')} onClick={() => onChange(k)}>{label}</button>)}</div>;
}

export function Field({ label, hint, children, className }: { label: ReactNode; hint?: ReactNode; children: ReactNode; className?: string }) {
  return <label className={cx('flex flex-col gap-1', className)}><span>{label}</span>{children}{hint && <span className="small muted">{hint}</span>}</label>;
}

export function Input({ className, ...rest }: InputHTMLAttributes<HTMLInputElement>) {
  return <input className={cx('input', className)} {...rest} />;
}

export function Select({ className, options, ...rest }: SelectHTMLAttributes<HTMLSelectElement> & { options: [string, ReactNode][] }) {
  return <select className={cx('input', className)} {...rest}>{options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>;
}

export function Stat({ label, value, note }: { label: ReactNode; value: ReactNode; note?: ReactNode }) {
  return <div className="card m-0"><div className="small muted">{label}</div><div className="mt-1 text-xl font-bold">{value}</div>{note && <div className="small muted mt-1">{note}</div>}</div>;
}

export function StatRow({ children }: { children: ReactNode }) {
  return <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4">{children}</div>;
}

/** A message line: errors in red, everything else as a notice. Renders nothing when empty. */
export function Message({ kind = 'notice', children }: { kind?: 'error' | 'notice'; children?: ReactNode }) {
  return children ? <div className={kind === 'error' ? 'error' : 'notice'}>{children}</div> : null;
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="small muted">{children}</p>;
}

export interface Column<R> { key: string; label: ReactNode; render: (row: R) => ReactNode; align?: 'right' }
export function DataTable<R>({ rows, columns, rowKey, empty = 'Nothing here yet.' }: { rows: R[] | null; columns: Column<R>[]; rowKey: (r: R) => string; empty?: ReactNode }) {
  if (!rows) return <p className="muted">Loading…</p>;
  if (!rows.length) return <Empty>{empty}</Empty>;
  return (
    <div className="table-wrap">
      <table className="table">
        <thead><tr>{columns.map((c) => <th key={c.key} className={c.align === 'right' ? 'text-right' : undefined}>{c.label}</th>)}</tr></thead>
        <tbody>{rows.map((r) => <tr key={rowKey(r)}>{columns.map((c) => <td key={c.key} className={c.align === 'right' ? 'text-right tabular-nums' : undefined}>{c.render(r)}</td>)}</tr>)}</tbody>
      </table>
    </div>
  );
}
