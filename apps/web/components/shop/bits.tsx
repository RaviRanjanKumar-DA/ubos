import type { ButtonHTMLAttributes, ReactNode } from 'react';

/** Buttons and fields of the shop, in the colour of the shop (--shop, set around every shop page). */
export const MAIN = 'inline-flex cursor-pointer items-center justify-center rounded-lg border-0 bg-[var(--shop)] px-6 py-3 text-base font-semibold text-[var(--shop-ink)] no-underline [font-family:inherit] disabled:cursor-default disabled:opacity-50';
export const PLAIN_BTN = 'inline-flex cursor-pointer items-center justify-center rounded-lg border border-solid border-neutral-300 bg-white px-4 py-2 text-neutral-900 no-underline [font-family:inherit] text-sm disabled:cursor-default disabled:opacity-50';
export const FIELD = 'block w-full rounded-lg border border-solid border-neutral-400 bg-white px-3 py-2.5 text-base text-neutral-900 [font-family:inherit]';
export const Main = ({ className = '', ...p }: ButtonHTMLAttributes<HTMLButtonElement>) => <button type="button" {...p} className={`${MAIN} ${className}`} />;
export const Plain = ({ className = '', ...p }: ButtonHTMLAttributes<HTMLButtonElement>) => <button type="button" {...p} className={`${PLAIN_BTN} ${className}`} />;
export const Labelled = ({ label, className = '', children }: { label: string; className?: string; children: ReactNode }) => <label className={`block text-sm font-medium ${className}`}><span className="mb-1 block">{label}</span>{children}</label>;
export const Wrong = ({ children }: { children: ReactNode }) => (children ? <p role="alert" className="m-0 my-3 rounded-lg bg-red-50 px-4 py-3 text-sm text-red-800">{children}</p> : null);
export const Note = ({ children }: { children: ReactNode }) => <p role="status" className="m-0 my-3 rounded-lg bg-neutral-100 px-4 py-3 text-sm">{children}</p>;

export function Stepper({ value, max, onChange, less, more }: { value: number; max: number; onChange: (n: number) => void; less: string; more: string }) {
  const b = 'h-10 w-10 cursor-pointer border-0 bg-transparent text-xl text-neutral-900 [font-family:inherit] disabled:cursor-default disabled:text-neutral-400';
  return <span className="inline-flex items-center rounded-lg border border-solid border-neutral-300"><button type="button" className={b} aria-label={less} disabled={value <= 1} onClick={() => onChange(value - 1)}>−</button><span className="min-w-8 text-center font-semibold" aria-live="polite">{value}</span><button type="button" className={b} aria-label={more} disabled={value >= max} onClick={() => onChange(value + 1)}>+</button></span>;
}
