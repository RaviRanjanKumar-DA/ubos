import { Button } from '@/components/ui';

/** Back and print, on screen only. */
export function PrintBar({ back, note, ready }: { back: string; note: string; ready: boolean }) {
  return (
    <div className="mx-auto mb-4 flex max-w-3xl flex-wrap items-center justify-between gap-3 print:hidden">
      <a className="text-sm" href={back}>Back to the brand kit</a>
      <Button size="sm" disabled={!ready} onClick={() => window.print()}>Print / Save as PDF</Button>
      <p className="m-0 w-full text-sm text-muted-foreground">{note}</p>
    </div>
  );
}
