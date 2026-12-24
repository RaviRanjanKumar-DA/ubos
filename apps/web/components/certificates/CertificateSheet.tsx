'use client';

import type { CertificateLook } from '@ubos/shared';

export interface Sheet { organization: string; number: string; code: string; name: string; course: string; issuedOn: string; look: CertificateLook; qrSvg?: string; checkAt?: string; logoUrl?: string | null }
const day = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-IN', { timeZone: 'UTC', day: 'numeric', month: 'long', year: 'numeric' });
/** Long names and course titles get smaller letters so they stay on the sheet. */
const size = (text: string, big: number, fits: number) => `${text.length <= fits ? big : Math.max(big * 0.45, (big * fits) / text.length)}cqw`;

function Signature({ name, title }: { name: string | null; title: string | null }) {
  if (!name) return <div />;
  return <div className="text-center"><div className="mx-auto mb-[0.6cqw] h-[4cqw] w-[20cqw] border-0 border-b border-solid border-neutral-500" /><div className="text-[1.6cqw] font-semibold">{name}</div>{title && <div className="text-[1.3cqw] text-neutral-600">{title}</div>}</div>;
}

/** One A4 landscape certificate. Every size follows the sheet's width, so it looks the same on a phone, a screen and paper. */
export function CertificateSheet({ s }: { s: Sheet }) {
  const l = s.look;
  const frame = l.style === 'classic' ? { border: `0.9cqw double ${l.color}` } : l.style === 'simple' ? { border: `0.15cqw solid ${l.color}` } : { borderLeft: `3.5cqw solid ${l.color}` };
  // Printed just under A4 height: at the full 210 mm, rounding pushes the sheet to a second page and prints it blank.
  return (
    <div className="aspect-[297/210] w-full overflow-hidden bg-white text-neutral-900 [container-type:inline-size] [print-color-adjust:exact] print:aspect-auto print:h-[209mm]">
      <div className={`flex h-full flex-col ${l.style === 'modern' ? '' : 'p-[2.2cqw]'}`}>
        <div className="flex min-h-0 flex-1 flex-col items-center justify-between px-[5cqw] py-[3cqw] text-center" style={frame}>
          <div className="flex flex-col items-center gap-[0.8cqw]">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {l.showLogo && s.logoUrl && <img src={s.logoUrl} alt="" className="h-[6cqw] max-w-[24cqw] object-contain" />}
            <div className="text-[2cqw] font-semibold">{s.organization}</div>
          </div>
          <div className="font-serif text-[4.6cqw] leading-tight font-bold" style={{ color: l.color }}>{l.heading}</div>
          <div className="flex w-full flex-col items-center gap-[1.1cqw]">
            {l.intro && <div className="text-[1.8cqw] text-neutral-600">{l.intro}</div>}
            <div className="max-w-full border-0 border-b border-solid border-neutral-300 px-[4cqw] pb-[0.6cqw] font-serif leading-tight break-words" style={{ fontSize: size(s.name, 4.4, 28) }}>{s.name}</div>
            {l.line && <div className="text-[1.8cqw] text-neutral-600">{l.line}</div>}
            <div className="max-w-full leading-tight font-semibold break-words" style={{ fontSize: size(s.course, 2.8, 48) }}>{s.course}</div>
          </div>
          <div className="grid w-full grid-cols-[1fr_auto_1fr] items-end gap-[2cqw]">
            <Signature name={l.signer1} title={l.signer1Title} />
            <div className="flex items-center gap-[1.2cqw] text-left">
              {s.qrSvg && <div className="h-[8.5cqw] w-[8.5cqw] [&>svg]:block [&>svg]:h-full [&>svg]:w-full" dangerouslySetInnerHTML={{ __html: s.qrSvg }} />}
              <div className="text-[1.2cqw] leading-snug text-neutral-600"><div>Date: <b>{day(s.issuedOn)}</b></div><div>No: <b>{s.number}</b></div><div>Code: <b>{s.code}</b></div>{s.checkAt && <div>{s.checkAt}</div>}</div>
            </div>
            <Signature name={l.signer2} title={l.signer2Title} />
          </div>
        </div>
      </div>
    </div>
  );
}
